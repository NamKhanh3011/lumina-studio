/**
 * Agent 4 — Persistent In-App Layer Vault (IndexedDB + Backend SQLite/R2-ready Sync)
 * Survives page reloads (F5). Stores Motion Clips, Music Stems, Cutouts/BGs, Color Presets & Blueprints.
 */

const DB_NAME = 'lumina_remix_vault_v1';
const DB_STORE = 'vault_items';
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        const os = db.createObjectStore(DB_STORE, { keyPath: 'id' });
        os.createIndex('category', 'category', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listVaultItems(category = 'all') {
  try {
    const db = await openDb();
    const items = await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    const filtered = category && category !== 'all'
      ? items.filter((i) => i.category === category)
      : items;
    return filtered.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  } catch {
    // Fallback to backend SQLite Vault
    try {
      const r = await fetch(`../api/vault${category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : ''}`);
      if (r.ok) return (await r.json()).items || [];
    } catch { /* ignore */ }
    return [];
  }
}

export async function saveVaultItem({ category, name, payload = {}, tags = [], asset_id = null, thumb_url = null }) {
  const rec = {
    id: `vlt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    category: category || 'motion_clips',
    name: String(name || 'Saved Layer').trim().slice(0, 120),
    tags: Array.isArray(tags) ? tags : [],
    payload,
    asset_id,
    thumb_url,
    created_at: Math.floor(Date.now() / 1000),
  };

  // Persist to IndexedDB immediately (guaranteed to survive F5 even offline)
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  // Best-effort sync to backend SQLite Vault (Cloudflare D1-ready schema)
  fetch('../api/vault', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rec),
  }).catch(() => {});

  return rec;
}

export async function deleteVaultItem(id) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  fetch(`../api/vault/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
}

export async function sendRemixToTimeline(remixPayload) {
  // Always write localStorage fallback so handoff works even without backend roundtrip
  try {
    localStorage.setItem('lumina_remix_handoff', JSON.stringify(remixPayload));
  } catch { /* ignore quota */ }

  let handoffId = 'local';
  try {
    const res = await fetch('../api/deconstruct/remix-handoff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(remixPayload),
    });
    if (res.ok) {
      const d = await res.json();
      if (d.id) handoffId = d.id;
    }
  } catch { /* use local fallback */ }

  window.location.href = `../video/?import_remix=${encodeURIComponent(handoffId)}`;
}
