/**
 * Lumina Studio — Shared Media Asset Store (Client + Server Sync + IndexedDB Offline Fallback)
 * Connects Photo Studio (/photo/), Audio Studio (/vocal/), AI Video Generator (/ai-video/),
 * and Video Timeline Editor (/video/) with zero download/re-upload friction.
 */

const IDB_NAME = 'lumina_shared_assets_v1';
const IDB_STORE = 'assets';
const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('lumina_asset_store') : null;

export function resolveApiBase() {
  return '..';
}

function openIdb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(record) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore offline storage errors
  }
}

async function idbList(kind = '') {
  try {
    const db = await openIdb();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result || []).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
        resolve(kind ? items.filter((i) => i.kind === kind) : items);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

async function idbDelete(id) {
  try {
    const db = await openIdb();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  } catch {
    // ignore
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Failed to encode asset blob'));
    fr.readAsDataURL(blob);
  });
}

export function onAssetStoreChange(callback) {
  if (!bc) return () => {};
  const handler = (ev) => callback(ev.data);
  bc.addEventListener('message', handler);
  return () => bc.removeEventListener('message', handler);
}

/**
 * Save a real Blob/File from Photo, Audio, or AI Video into the Shared Media Asset Store.
 */
export async function saveAssetToStore({
  blob,
  name,
  kind,
  sourceModule = 'upload',
  metadata = {},
}) {
  if (!blob) throw new Error('Asset blob is required');
  const mimeType = blob.type || (kind === 'image' ? 'image/png' : kind === 'audio' ? 'audio/wav' : 'video/mp4');
  const apiBase = resolveApiBase();

  try {
    const dataUrl = await blobToDataUrl(blob);
    const res = await fetch(`${apiBase}/api/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name || `${kind}-${Date.now()}`,
        kind,
        mime_type: mimeType,
        source_module: sourceModule,
        data_b64: dataUrl,
        metadata,
      }),
    });
    if (res.ok) {
      const saved = await res.json();
      const asset = saved.asset || saved;
      bc?.postMessage({ type: 'asset_added', asset });
      return asset;
    }
  } catch {
    // fall through to IndexedDB offline storage
  }

  const localId = `local_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const localAsset = {
    id: localId,
    kind,
    name: name || `${kind}-${localId}`,
    source_module: sourceModule,
    mime_type: mimeType,
    size_bytes: blob.size || 0,
    blob,
    url: URL.createObjectURL(blob),
    thumb_url: kind === 'image' ? URL.createObjectURL(blob) : null,
    metadata,
    created_at: Math.floor(Date.now() / 1000),
    localOnly: true,
  };
  await idbPut(localAsset);
  bc?.postMessage({ type: 'asset_added', asset: { ...localAsset, blob: null } });
  return localAsset;
}

export async function listStoreAssets(kind = '') {
  const apiBase = resolveApiBase();
  const qs = kind ? `?kind=${encodeURIComponent(kind)}` : '';
  let serverItems = [];
  try {
    const res = await fetch(`${apiBase}/api/assets${qs}`);
    if (res.ok) {
      const data = await res.json();
      serverItems = Array.isArray(data.assets) ? data.assets : [];
    }
  } catch {
    // offline fallback
  }
  const localItems = await idbList(kind);
  const localWithUrls = localItems.map((it) => ({
    ...it,
    url: it.blob ? URL.createObjectURL(it.blob) : it.url,
    thumb_url: it.kind === 'image' && it.blob ? URL.createObjectURL(it.blob) : it.thumb_url,
  }));
  return [...serverItems, ...localWithUrls].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
}

export async function getStoreAsset(assetId) {
  if (!assetId) return null;
  if (assetId.startsWith('local_')) {
    const list = await idbList();
    const hit = list.find((a) => a.id === assetId);
    if (hit && hit.blob) {
      return { ...hit, url: URL.createObjectURL(hit.blob) };
    }
    return hit || null;
  }
  try {
    const res = await fetch(`${resolveApiBase()}/api/assets/${encodeURIComponent(assetId)}`);
    if (res.ok) {
      const d = await res.json();
      return d.asset || d;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function deleteStoreAsset(assetId) {
  if (!assetId) return false;
  if (assetId.startsWith('local_')) {
    await idbDelete(assetId);
    bc?.postMessage({ type: 'asset_deleted', id: assetId });
    return true;
  }
  try {
    const res = await fetch(`${resolveApiBase()}/api/assets/${encodeURIComponent(assetId)}/delete`, {
      method: 'POST',
    });
    if (res.ok) {
      bc?.postMessage({ type: 'asset_deleted', id: assetId });
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

export function sendToAiVideo({ imageId = '', audioId = '', mode = '' } = {}) {
  const qs = new URLSearchParams();
  if (imageId) qs.set('image', imageId);
  if (audioId) qs.set('audio', audioId);
  if (mode) qs.set('mode', mode);
  window.location.href = `../ai-video/${qs.toString() ? '?' + qs.toString() : ''}`;
}
