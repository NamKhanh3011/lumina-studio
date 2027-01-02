/**
 * Lumina3D — Unified Smart Cross-Platform Install App Button & Modal
 * Features:
 *   - Auto-hides when running inside standalone PWA or Capacitor native APK
 *   - Auto-mounts #btn-install-pwa into .studio-header > .sh-right (reuses if already present)
 *   - Captures real beforeinstallprompt & appinstalled events
 *   - Fetches /api/app-config for VITE_APK_DOWNLOAD_URL (never uses dead 404 links)
 *   - Platform-smart modal: Android (APK + 1-Tap PWA), iOS (Share -> Home Screen guide),
 *     Desktop (Install Desktop App + real pure-JS scannable QR Code SVG)
 *   - Registers Service Worker & displays live update toast when a new version is waiting
 */

// ── Minimal Pure-JS QR Code SVG Generator (Versions 1–6, Byte Mode, ECC-L) ──
const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function qrPolyMul(a, b) {
  const out = new Uint8Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (!a[i]) continue;
    for (let j = 0; j < b.length; j++) {
      if (!b[j]) continue;
      out[i + j] ^= QR_GF_EXP[QR_GF_LOG[a[i]] + QR_GF_LOG[b[j]]];
    }
  }
  return out;
}

function qrRsEc(data, ecLen) {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) gen = qrPolyMul(gen, new Uint8Array([1, QR_GF_EXP[i]]));
  const msg = new Uint8Array(data.length + ecLen);
  msg.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i];
    if (!coef) continue;
    for (let j = 0; j < gen.length; j++) msg[i + j] ^= QR_GF_EXP[QR_GF_LOG[gen[j]] + QR_GF_LOG[coef]];
  }
  return msg.slice(data.length);
}

// Single-block ECC-L tables for Versions 1..6 (max byte payload 134 bytes)
const QR_VERSIONS = [
  null,
  { size: 21, dataCw: 19, ecCw: 7, align: [] },
  { size: 25, dataCw: 34, ecCw: 10, align: [6, 18] },
  { size: 29, dataCw: 55, ecCw: 15, align: [6, 22] },
  { size: 33, dataCw: 80, ecCw: 20, align: [6, 26] },
  { size: 37, dataCw: 108, ecCw: 26, align: [6, 30] },
  { size: 41, dataCw: 136, ecCw: 18, align: [6, 34] }, // v6 has 2 blocks if used; clamp payload to v5 (106 bytes)
];

function buildQrSvg(text) {
  const bytes = new TextEncoder().encode(String(text || 'https://studio.namkhanh3011.workers.dev/'));
  let ver = 1;
  for (let v = 1; v <= 5; v++) {
    if (bytes.length + 2 <= QR_VERSIONS[v].dataCw) { ver = v; break; }
    ver = 5;
  }
  const spec = QR_VERSIONS[ver];
  const maxBytes = spec.dataCw - 2;
  const payload = bytes.slice(0, maxBytes);

  // Bit stream: 0100 (byte mode) + 8-bit length + data + terminator + pad bytes
  const bits = [];
  const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(payload.length, 8);
  for (const b of payload) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < spec.dataCw * 8; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const cw = new Uint8Array(spec.dataCw);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | bits[i * 8 + k];
    cw[i] = v;
  }
  let padIdx = 0;
  for (let i = Math.floor(bits.length / 8); i < spec.dataCw; i++) {
    cw[i] = padIdx++ % 2 === 0 ? 0xec : 0x11;
  }
  const ec = qrRsEc(cw, spec.ecCw);
  const stream = [];
  for (const b of cw) for (let i = 7; i >= 0; i--) stream.push((b >> i) & 1);
  for (const b of ec) for (let i = 7; i >= 0; i--) stream.push((b >> i) & 1);

  const n = spec.size;
  const mat = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const res = Array.from({ length: n }, () => new Uint8Array(n));

  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r; const cc = c0 + c;
        if (rr < 0 || rr >= n || cc < 0 || cc >= n) continue;
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        mat[rr][cc] = inOuter && (onBorder || inCore) ? 1 : 0;
        res[rr][cc] = 1;
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns
  if (spec.align.length >= 2) {
    const ar = spec.align[1]; const ac = spec.align[1];
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const rr = ar + r; const cc = ac + c;
        if (res[rr][cc]) continue;
        mat[rr][cc] = (Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0)) ? 1 : 0;
        res[rr][cc] = 1;
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    if (!res[6][i]) { mat[6][i] = i % 2 === 0 ? 1 : 0; res[6][i] = 1; }
    if (!res[i][6]) { mat[i][6] = i % 2 === 0 ? 1 : 0; res[i][6] = 1; }
  }
  mat[n - 8][8] = 1; res[n - 8][8] = 1;

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { res[8][i] = 1; res[i][8] = 1; }
  }
  for (let i = 0; i < 8; i++) {
    res[8][n - 1 - i] = 1;
    if (i < 7) res[n - 1 - i][8] = 1;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  let bitPos = 0;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (res[r][c]) continue;
        const bit = bitPos < stream.length ? stream[bitPos++] : 0;
        mat[r][c] = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
      }
    }
    up = !up;
  }

  // Format bits for ECC-L (01) + Mask 0 (000) -> BCH = 0x77c4
  const fmt = 0x77c4;
  for (let i = 0; i < 15; i++) {
    const bit = (fmt >> i) & 1;
    if (i < 6) mat[i][8] = bit;
    else if (i < 8) mat[i + 1][8] = bit;
    else mat[n - 15 + i][8] = bit;

    if (i < 8) mat[8][n - 1 - i] = bit;
    else if (i < 9) mat[8][15 - i] = bit;
    else mat[8][14 - i] = bit;
  }

  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c] === 1) rects += `<rect x="${c + 2}" y="${r + 2}" width="1" height="1"/>`;
    }
  }
  const vb = n + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#fff"/><g fill="#090A0D">${rects}</g></svg>`;
}

// ── Platform Detection & App Config ──
function detectPlatform() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function isRunningInstalled() {
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const nativeCap = Boolean(window.Capacitor?.isNativePlatform?.());
  return Boolean(standalone || nativeCap);
}

function resolvePrefix() {
  const p = window.location.pathname || '/';
  return (p === '/' || p === '/index.html' || p.endsWith('/lumina-studio/')) ? '.' : '..';
}

let deferredPrompt = null;
let appConfig = {
  apk_download_url: '',
  apk_version: '3.2.0',
  apk_size_mb: '8.4',
  env_var_name: 'VITE_APK_DOWNLOAD_URL',
};

function showUpdateToast(reg) {
  if (document.getElementById('lia-update-toast')) return;
  const toast = document.createElement('div');
  toast.id = 'lia-update-toast';
  toast.className = 'lia-update-toast';
  toast.innerHTML = '<span>Có bản cập nhật mới</span><button type="button" class="lia-update-btn">Cập nhật ngay</button>';
  toast.querySelector('button').addEventListener('click', () => {
    if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(() => window.location.reload(), 180);
  });
  document.body.appendChild(toast);
}

function registerServiceWorker(prefix) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register(`${prefix}/sw.js`).then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateToast(reg);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateToast(reg);
      });
    });
  }).catch(() => {});
}

function ensureHeaderButton() {
  let btn = document.getElementById('btn-install-pwa');
  if (!btn) {
    const right = document.querySelector('header.studio-header .sh-right');
    if (!right) return null;
    btn = document.createElement('button');
    btn.id = 'btn-install-pwa';
    btn.type = 'button';
    btn.className = 'sh-install-btn';
    btn.title = 'Install Lumina3D App (Android APK / iOS / Desktop)';
    btn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3v12"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <path d="M5 20h14"></path>
      </svg>
      <span class="sh-compact-sm-hide">Install</span>
    `;
    const langSel = right.querySelector('#lang-select');
    if (langSel && langSel.nextSibling) right.insertBefore(btn, langSel.nextSibling);
    else right.prepend(btn);
  }
  if (isRunningInstalled()) {
    btn.classList.add('hidden');
  }
  return btn;
}

function buildModal(prefix) {
  let modal = document.getElementById('lumina-install-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'lumina-install-modal';
  modal.className = 'lia-backdrop hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Install Lumina3D Studio');
  modal.innerHTML = `
    <div class="lia-card">
      <div class="lia-head">
        <div class="lia-brand-row">
          <img class="lia-app-icon" src="${prefix}/icons/icon-192.png" alt="Lumina3D">
          <div>
            <h3 class="lia-title">Cài đặt Lumina3D Studio</h3>
            <p class="lia-sub">Native feel &bull; Không cần mở trình duyệt</p>
          </div>
        </div>
        <button id="lia-close-btn" type="button" class="lia-close" aria-label="Close">&times;</button>
      </div>

      <div class="lia-tabs" role="tablist">
        <button type="button" class="lia-tab" data-plat="android">Android</button>
        <button type="button" class="lia-tab" data-plat="ios">iPhone / iPad</button>
        <button type="button" class="lia-tab" data-plat="desktop">Máy tính</button>
      </div>

      <div class="lia-body">
        <!-- Android Pane -->
        <div class="lia-pane" data-pane="android">
          <div id="lia-apk-slot"></div>
          <div class="lia-meta-row">
            <span>Phiên bản</span>
            <span id="lia-apk-meta" class="lia-mono">v3.2.0 &bull; 8.4 MB</span>
          </div>
          <button id="lia-btn-pwa-android" type="button" class="lia-btn-pwa">
            Cài nhanh 1 chạm (Instant App / PWA)
          </button>
          <div class="lia-steps">
            <div class="lia-step"><span class="lia-step-num">1</span><span>Tải xuống file <strong>.APK</strong> hoặc bấm <strong>Cài nhanh 1 chạm</strong>.</span></div>
            <div class="lia-step"><span class="lia-step-num">2</span><span>Mở file vừa tải và chọn <strong>Cài đặt</strong> (cho phép nguồn không xác định nếu Android hỏi).</span></div>
          </div>
        </div>

        <!-- iOS Pane -->
        <div class="lia-pane hidden" data-pane="ios">
          <div class="lia-warn-box">
            iOS không hỗ trợ cài file <code>.apk</code>. Dùng hướng dẫn Safari dưới đây để thêm app gốc lên Màn hình chính (miễn phí, chạy toàn màn hình).
          </div>
          <div class="lia-steps">
            <div class="lia-step"><span class="lia-step-num">1</span><span>Chạm vào nút <strong>Chia sẻ (Share)</strong> ở thanh dưới cùng Safari (biểu tượng mũi tên hướng lên).</span></div>
            <div class="lia-step"><span class="lia-step-num">2</span><span>Cuộn xuống và chọn <strong>&ldquo;Thêm vào Màn hình chính&rdquo; (Add to Home Screen)</strong>.</span></div>
            <div class="lia-step"><span class="lia-step-num">3</span><span>Chạm <strong>&ldquo;Thêm&rdquo; (Add)</strong> ở góc trên bên phải để hoàn tất.</span></div>
          </div>
        </div>

        <!-- Desktop Pane -->
        <div class="lia-pane hidden" data-pane="desktop">
          <button id="lia-btn-pwa-desktop" type="button" class="lia-btn-pwa">
            Cài Desktop Studio App (Chrome / Edge)
          </button>
          <div class="lia-qr-box">
            <div id="lia-qr-target" class="lia-qr-frame"></div>
            <div class="type-body" style="text-align:center;">Quét mã QR bằng điện thoại để tải app / mở trực tiếp</div>
            <div id="lia-qr-url" class="lia-qr-url"></div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  const close = () => modal.classList.add('hidden');
  modal.querySelector('#lia-close-btn').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

  const switchPlat = (plat) => {
    modal.querySelectorAll('.lia-tab').forEach((t) => t.classList.toggle('active', t.dataset.plat === plat));
    modal.querySelectorAll('.lia-pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== plat));
  };
  modal.querySelectorAll('.lia-tab').forEach((t) => t.addEventListener('click', () => switchPlat(t.dataset.plat)));

  const triggerPwaPrompt = async (btnEl) => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      deferredPrompt = null;
      return;
    }
    const prev = btnEl.textContent;
    btnEl.textContent = 'Mở menu trình duyệt (⋮) → Cài đặt ứng dụng';
    setTimeout(() => { btnEl.textContent = prev; }, 3500);
  };

  modal.querySelector('#lia-btn-pwa-android').addEventListener('click', (e) => triggerPwaPrompt(e.currentTarget));
  modal.querySelector('#lia-btn-pwa-desktop').addEventListener('click', (e) => triggerPwaPrompt(e.currentTarget));

  modal._syncContent = () => {
    const slot = modal.querySelector('#lia-apk-slot');
    const meta = modal.querySelector('#lia-apk-meta');
    meta.textContent = `v${appConfig.apk_version} • ${appConfig.apk_size_mb} MB`;
    if (appConfig.apk_download_url) {
      slot.innerHTML = `<a class="lia-btn-apk" href="${appConfig.apk_download_url}" download="Lumina3D-Studio.apk">Tải file Android (.APK) — v${appConfig.apk_version}</a>`;
    } else {
      slot.innerHTML = `<div class="lia-warn-box">Chưa cấu hình URL file APK trực tiếp. Hãy điền biến <code>${appConfig.env_var_name}</code> trong file <code>.env</code> (trỏ tới GitHub Releases hoặc R2) sau khi build APK ở Phase 3, hoặc dùng nút <strong>Cài nhanh 1 chạm (PWA)</strong> ngay bên dưới!</div>`;
    }
    const qrTarget = appConfig.apk_download_url || `${window.location.origin}/`;
    modal.querySelector('#lia-qr-target').innerHTML = buildQrSvg(qrTarget);
    modal.querySelector('#lia-qr-url').textContent = qrTarget;
  };

  switchPlat(detectPlatform());
  modal._syncContent();
  return modal;
}

async function initInstallApp() {
  const prefix = resolvePrefix();
  registerServiceWorker(prefix);

  // Global beforeinstallprompt & appinstalled hooks
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const btn = document.getElementById('btn-install-pwa');
    if (btn && !isRunningInstalled()) btn.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    document.getElementById('btn-install-pwa')?.classList.add('hidden');
    document.getElementById('lumina-install-modal')?.classList.add('hidden');
  });

  const btn = ensureHeaderButton();
  const modal = buildModal(prefix);

  // Fetch live APK release metadata from backend (never invent fake URLs)
  try {
    const res = await fetch(`${prefix}/api/app-config`);
    if (res.ok) {
      const cfg = await res.json();
      appConfig = { ...appConfig, ...cfg };
      modal._syncContent();
    }
  } catch { /* keep empty URL guidance */ }

  if (btn) {
    btn.addEventListener('click', () => {
      modal._syncContent();
      modal.classList.remove('hidden');
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initInstallApp);
} else {
  initInstallApp();
}
