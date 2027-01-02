/**
 * Lumina3D Studio — Native Capacitor Android Runtime Bridge
 *
 * Safe zero-overhead no-op on normal desktop/mobile web browsers.
 * Inside Capacitor Android APK (`window.Capacitor.isNativePlatform() === true`):
 *   - Configures dark #090A0D StatusBar & hides SplashScreen smoothly
 *   - Wires Android hardware Back button (close modal -> history.back -> double-back exit)
 *   - Proxies relative `/api/*` fetch + media element `src` calls to live Worker backend
 *   - Intercepts `blob:`/`data:` `a[download]` clicks and saves to Android Documents/Lumina3D + Share Sheet
 *   - Provides `window.LuminaNative` helpers: haptic(), ensureMediaPermissions(), saveAndShareFile()
 */

const LIVE_API_ORIGIN = 'https://studio.namkhanh3011.workers.dev';
const TOAST_ID = 'lumina-native-toast';
const BACK_EXIT_WINDOW_MS = 2000;

function isNative() {
  try {
    return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  } catch {
    return false;
  }
}

function getPlugin(name) {
  try {
    return window.Capacitor?.Plugins?.[name] || null;
  } catch {
    return null;
  }
}

function showNativeToast(message, durationMs = 2400) {
  if (!document.body) return;
  let el = document.getElementById(TOAST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = TOAST_ID;
    el.setAttribute('role', 'status');
    el.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:calc(76px + env(safe-area-inset-bottom, 0px))',
      'transform:translateX(-50%)',
      'z-index:12000',
      'max-width:min(90vw, 380px)',
      'padding:10px 16px',
      'border-radius:999px',
      'background:rgba(17,19,24,0.96)',
      'border:1px solid rgba(255,255,255,0.14)',
      'color:#F3F4F6',
      'font-family:"Be Vietnam Pro",system-ui,sans-serif',
      'font-size:13px',
      'font-weight:500',
      'line-height:1.3',
      'text-align:center',
      'box-shadow:0 12px 32px rgba(0,0,0,0.55)',
      'pointer-events:none',
      'transition:opacity 0.2s ease',
    ].join(';');
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.style.opacity = '1';
  clearTimeout(el.__hideTimer);
  el.__hideTimer = setTimeout(() => {
    el.style.opacity = '0';
  }, durationMs);
}

function haptic(style = 'light') {
  const normalized = String(style || 'light').toUpperCase();
  const hapticsPlugin = getPlugin('Haptics');
  if (isNative() && hapticsPlugin && typeof hapticsPlugin.impact === 'function') {
    const allowed = normalized === 'HEAVY' ? 'HEAVY' : (normalized === 'MEDIUM' ? 'MEDIUM' : 'LIGHT');
    hapticsPlugin.impact({ style: allowed }).catch(() => {});
    return;
  }
  try {
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(normalized === 'HEAVY' ? 20 : (normalized === 'MEDIUM' ? 14 : 10));
    }
  } catch { /* ignore */ }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

function sanitizeFilename(name) {
  const base = String(name || `lumina-${Date.now()}.bin`).trim() || `lumina-${Date.now()}.bin`;
  return base.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
}

function browserFallbackDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

async function saveAndShareFile({ blob, filename, mimeType = '', title = 'Lumina3D Studio' } = {}) {
  if (!blob) return { ok: false, reason: 'missing_blob' };
  const safeName = sanitizeFilename(filename);
  const fsPlugin = getPlugin('Filesystem');
  const sharePlugin = getPlugin('Share');

  if (isNative() && fsPlugin && typeof fsPlugin.writeFile === 'function') {
    try {
      const perm = await ensureMediaPermissions('storage');
      if (!perm.granted && perm.reason === 'denied') {
        showNativeToast('Cần quyền bộ nhớ để lưu file. Mở Cài đặt ứng dụng để cấp quyền.');
      }
      const data = await blobToBase64(blob);
      const path = `Lumina3D/${safeName}`;
      const writeRes = await fsPlugin.writeFile({
        path,
        data,
        directory: 'DOCUMENTS',
        recursive: true,
      });
      showNativeToast(`Đã lưu vào Documents/${path}`);
      if (sharePlugin && typeof sharePlugin.share === 'function' && writeRes?.uri) {
        try {
          await sharePlugin.share({
            title,
            text: safeName,
            url: writeRes.uri,
            dialogTitle: 'Chia sẻ file từ Lumina3D Studio',
          });
        } catch {
          /* User cancelled Android Share Sheet */
        }
      }
      return { ok: true, uri: writeRes?.uri || '', path, mimeType };
    } catch (err) {
      showNativeToast(`Không thể lưu file native: ${err?.message || err}`);
      return { ok: false, reason: String(err?.message || err) };
    }
  }

  browserFallbackDownload(blob, safeName);
  return { ok: true, fallback: true, filename: safeName };
}

async function ensureMediaPermissions(kind = 'microphone') {
  const mode = String(kind || 'microphone').toLowerCase();

  if (mode === 'storage') {
    const fsPlugin = getPlugin('Filesystem');
    if (isNative() && fsPlugin && typeof fsPlugin.checkPermissions === 'function') {
      try {
        const status = await fsPlugin.checkPermissions();
        if (status?.publicStorage === 'granted') return { granted: true };
        const req = await fsPlugin.requestPermissions();
        if (req?.publicStorage === 'granted') return { granted: true };
        showNativeToast('Vui lòng cấp quyền Bộ nhớ trong Cài đặt Android để lưu & đọc media.');
        return { granted: false, reason: 'denied' };
      } catch (err) {
        return { granted: false, reason: String(err?.message || err) };
      }
    }
    return { granted: true };
  }

  if (mode === 'camera') {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { granted: false, reason: 'unsupported' };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      stream.getTracks().forEach((t) => t.stop());
      return { granted: true };
    } catch (err) {
      showNativeToast('Bị từ chối quyền Camera. Hãy bật Camera trong Cài đặt ứng dụng.');
      return { granted: false, reason: String(err?.name || err) };
    }
  }

  // Default: microphone
  if (!navigator.mediaDevices?.getUserMedia) {
    return { granted: false, reason: 'unsupported' };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return { granted: true };
  } catch (err) {
    showNativeToast('Bị từ chối quyền Micro. Hãy bật Microphone trong Cài đặt ứng dụng.');
    return { granted: false, reason: String(err?.name || err) };
  }
}

function rewriteApiUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed) return rawUrl;

  if (trimmed.startsWith('/api/')) {
    return `${LIVE_API_ORIGIN}${trimmed}`;
  }
  if (trimmed.startsWith('./api/')) {
    return `${LIVE_API_ORIGIN}/${trimmed.slice(2)}`;
  }
  if (trimmed.startsWith('../api/')) {
    return `${LIVE_API_ORIGIN}/${trimmed.slice(3)}`;
  }

  try {
    const resolved = new URL(trimmed, window.location.href);
    if (resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/')) {
      return `${LIVE_API_ORIGIN}${resolved.pathname}${resolved.search}${resolved.hash}`;
    }
  } catch { /* ignore malformed URL */ }

  return rawUrl;
}

function installNativeApiProxy() {
  if (window.__luminaNativeFetchPatched) return;
  window.__luminaNativeFetchPatched = true;
  const origFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    try {
      if (typeof input === 'string') {
        return origFetch(rewriteApiUrl(input), init);
      }
      if (input instanceof URL) {
        return origFetch(rewriteApiUrl(input.toString()), init);
      }
      if (input instanceof Request) {
        const nextUrl = rewriteApiUrl(input.url);
        if (nextUrl !== input.url) {
          return origFetch(new Request(nextUrl, input), init);
        }
      }
    } catch { /* fall through to original fetch */ }
    return origFetch(input, init);
  };
}

function patchElementSrcSetter(proto) {
  if (!proto) return;
  const desc = Object.getOwnPropertyDescriptor(proto, 'src');
  if (!desc || !desc.set || desc.set.__luminaPatched) return;
  const origSet = desc.set;
  const wrapped = function setPatchedSrc(val) {
    return origSet.call(this, typeof val === 'string' ? rewriteApiUrl(val) : val);
  };
  wrapped.__luminaPatched = true;
  Object.defineProperty(proto, 'src', {
    configurable: true,
    enumerable: desc.enumerable,
    get: desc.get,
    set: wrapped,
  });
}

function rewriteExistingMediaNodes() {
  document.querySelectorAll('img[src], audio[src], video[src], source[src]').forEach((el) => {
    const raw = el.getAttribute('src');
    if (!raw) return;
    const next = rewriteApiUrl(raw);
    if (next !== raw) el.setAttribute('src', next);
  });
}

function installNativeMediaSrcProxy() {
  patchElementSrcSetter(window.HTMLMediaElement?.prototype);
  patchElementSrcSetter(window.HTMLImageElement?.prototype);
  patchElementSrcSetter(window.HTMLSourceElement?.prototype);

  const runObserver = () => {
    rewriteExistingMediaNodes();
    if (!document.documentElement || window.__luminaMediaObserver) return;
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.attributeName === 'src' && m.target) {
          const raw = m.target.getAttribute('src');
          if (raw) {
            const next = rewriteApiUrl(raw);
            if (next !== raw) m.target.setAttribute('src', next);
          }
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((node) => {
            if (node.nodeType !== 1) return;
            if (node.hasAttribute?.('src')) {
              const raw = node.getAttribute('src');
              const next = rewriteApiUrl(raw);
              if (next !== raw) node.setAttribute('src', next);
            }
            node.querySelectorAll?.('img[src], audio[src], video[src], source[src]').forEach((el) => {
              const raw = el.getAttribute('src');
              const next = rewriteApiUrl(raw);
              if (next !== raw) el.setAttribute('src', next);
            });
          });
        }
      }
    });
    obs.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src'],
    });
    window.__luminaMediaObserver = obs;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runObserver, { once: true });
  } else {
    runObserver();
  }
}

function installDownloadInterceptor() {
  document.addEventListener('click', (event) => {
    const anchor = event.target?.closest?.('a[download]');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!href.startsWith('blob:') && !href.startsWith('data:')) return;
    event.preventDefault();
    event.stopPropagation();

    const filename = anchor.getAttribute('download') || `lumina-${Date.now()}.bin`;
    fetch(href)
      .then((res) => res.blob())
      .then((blob) => saveAndShareFile({ blob, filename, mimeType: blob.type || '' }))
      .catch((err) => showNativeToast(`Lỗi xuất file: ${err?.message || err}`));
  }, true);
}

function installBackButtonHandler() {
  const appPlugin = getPlugin('App');
  if (!appPlugin || typeof appPlugin.addListener !== 'function') return;

  let lastBackTs = 0;
  appPlugin.addListener('backButton', () => {
    // 1. Close visible modal/dialog first
    const openModal = document.querySelector(
      '.lia-backdrop:not(.hidden), .modal-backdrop:not(.hidden), .modal:not(.hidden)'
    );
    if (openModal) {
      const closeBtn = openModal.querySelector('[aria-label="Close"], .lia-close, .modal-close, .btn-close');
      if (closeBtn) closeBtn.click();
      else openModal.classList.add('hidden');
      return;
    }

    // 2. Navigate back inside app when not on Hub root
    const path = (window.location.pathname || '/').toLowerCase();
    const isHubRoot = path === '/' || path === '/index.html' || path === '/lumina-studio/';
    if (!isHubRoot && window.history.length > 1) {
      window.history.back();
      return;
    }
    if (!isHubRoot) {
      window.location.href = '../';
      return;
    }

    // 3. Double-back to exit from Hub root
    const now = Date.now();
    if (now - lastBackTs < BACK_EXIT_WINDOW_MS) {
      appPlugin.exitApp?.();
    } else {
      lastBackTs = now;
      showNativeToast('Nhấn Back lần nữa để thoát', BACK_EXIT_WINDOW_MS);
    }
  });
}

function installStatusAndSplash() {
  const statusBar = getPlugin('StatusBar');
  if (statusBar) {
    statusBar.setBackgroundColor?.({ color: '#090A0D' }).catch?.(() => {});
    statusBar.setStyle?.({ style: 'DARK' }).catch?.(() => {});
    statusBar.setOverlaysWebView?.({ overlay: false }).catch?.(() => {});
  }

  const hideSplash = () => {
    const splash = getPlugin('SplashScreen');
    if (splash && typeof splash.hide === 'function') {
      splash.hide({ fadeOutDuration: 220 }).catch?.(() => {});
    }
  };
  if (document.readyState === 'complete') {
    setTimeout(hideSplash, 120);
  } else {
    window.addEventListener('load', () => setTimeout(hideSplash, 120), { once: true });
  }
}

function installAutoHaptics() {
  const selector = '#btn-rec-toggle, #btn-vo-record, #btn-split, .preset-card, .preset-chip, [data-haptic]';
  document.addEventListener('click', (event) => {
    if (event.target?.closest?.(selector)) {
      haptic('light');
    }
  }, true);
}

// Expose global bridge across all platforms (web + native APK)
window.LuminaNative = {
  isNative,
  apiOrigin: LIVE_API_ORIGIN,
  haptic,
  ensureMediaPermissions,
  saveAndShareFile,
  rewriteApiUrl,
  showToast: showNativeToast,
};

// Strictly guard native-only hooks so web browsers have zero side effects
if (isNative()) {
  document.documentElement.classList.add('is-capacitor-native');
  installNativeApiProxy();
  installNativeMediaSrcProxy();
  installDownloadInterceptor();
  installBackButtonHandler();
  installStatusAndSplash();
  installAutoHaptics();
}
