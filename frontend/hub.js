import { initI18n } from './shared/i18n.js?v=1';
import { VIRAL_PRESETS } from './shared/presets.js?v=1';

const TOKEN_KEY = 'lumina_studio_vip_token';
const PENDING_EMAIL_KEY = 'lumina_studio_pending_vip_email';
const FAV_KEY = 'lumina_studio_fav_looks';
const LIFETIME_SECONDS = 3153600000;

const SAMPLE_PHOTOS = [
  './photo/samples/backlit_portrait.jpg',
  './photo/samples/night_cafe.jpg',
  './photo/samples/indoor_desk.jpg',
];

const CSS_FILTER_MAP = {
  teal_orange: 'contrast(1.16) saturate(1.25) sepia(0.14) hue-rotate(-8deg)',
  fuji_chrome: 'contrast(1.12) saturate(0.86) sepia(0.08)',
  portra_400: 'brightness(1.06) contrast(0.98) sepia(0.18) saturate(1.08)',
  cinestill_800t: 'contrast(1.18) saturate(1.22) hue-rotate(10deg)',
  tokyo_cyber: 'contrast(1.24) saturate(1.48) hue-rotate(-14deg)',
  dark_moody: 'brightness(0.86) contrast(1.28) saturate(0.68)',
  old_money: 'contrast(1.06) sepia(0.22) saturate(0.82)',
  kdrama_glow: 'brightness(1.12) contrast(0.92) saturate(1.05)',
  xiaohongshu: 'brightness(1.14) contrast(1.04) saturate(1.12)',
  vintage_90s: 'sepia(0.28) contrast(1.08) saturate(0.94)',
  golden_vlog: 'brightness(1.06) sepia(0.22) saturate(1.26)',
  ocr_crisp: 'contrast(1.24) brightness(1.04) saturate(1.04)',
};

const COLLAGE_LAYOUTS = [
  // 10 Multi-Photo Instagram Templates (2P to 9P)
  { id: 'split_v', name: '2 Side', mode: 'templates', cells: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] },
  { id: 'split_h', name: '2 Stack', mode: 'templates', cells: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]] },
  { id: 'hero_3', name: '3 Hero', mode: 'templates', cells: [[0, 0, 1, 0.58], [0, 0.58, 0.5, 0.42], [0.5, 0.58, 0.5, 0.42]] },
  { id: 'top3_hero', name: '4 TopStrip', mode: 'templates', cells: [[0, 0, 0.333, 0.28], [0.333, 0, 0.334, 0.28], [0.667, 0, 0.333, 0.28], [0, 0.28, 1, 0.72]] },
  { id: 'hero_3bot', name: '4 Side', mode: 'templates', cells: [[0, 0, 0.6, 1], [0.6, 0, 0.4, 0.333], [0.6, 0.333, 0.4, 0.334], [0.6, 0.667, 0.4, 0.333]] },
  { id: 'grid_4', name: '4 Grid', mode: 'templates', cells: [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]] },
  { id: 'bento_5', name: '5 Bento', mode: 'templates', cells: [[0, 0, 0.5, 0.56], [0.5, 0, 0.5, 0.56], [0, 0.56, 0.333, 0.44], [0.333, 0.56, 0.334, 0.44], [0.667, 0.56, 0.333, 0.44]] },
  { id: 'grid_6', name: '6 Dump', mode: 'templates', cells: [[0, 0, 0.5, 0.333], [0.5, 0, 0.5, 0.333], [0, 0.333, 0.5, 0.334], [0.5, 0.333, 0.5, 0.334], [0, 0.667, 0.5, 0.333], [0.5, 0.667, 0.5, 0.333]] },
  { id: 'mosaic_6', name: '6 Mosaic', mode: 'templates', cells: [[0.2, 0, 0.6, 0.34], [0, 0.34, 0.5, 0.33], [0.5, 0.34, 0.5, 0.33], [0, 0.67, 0.333, 0.33], [0.333, 0.67, 0.334, 0.33], [0.667, 0.67, 0.333, 0.33]] },
  { id: 'grid_9', name: '9 Grid', mode: 'templates', cells: [[0, 0, 0.333, 0.333], [0.333, 0, 0.334, 0.333], [0.667, 0, 0.333, 0.333], [0, 0.333, 0.333, 0.334], [0.333, 0.333, 0.334, 0.334], [0.667, 0.333, 0.333, 0.334], [0, 0.667, 0.333, 0.333], [0.333, 0.667, 0.334, 0.333], [0.667, 0.667, 0.333, 0.333]] },
  // 4 PicStrip / Film Strip Layouts
  { id: 'strip_3v', name: '3 Strip', mode: 'picstrip', cells: [[0, 0, 1, 0.333], [0, 0.333, 1, 0.334], [0, 0.667, 1, 0.333]] },
  { id: 'strip_4v', name: '4 Cuts', mode: 'picstrip', cells: [[0, 0, 1, 0.25], [0, 0.25, 1, 0.25], [0, 0.5, 1, 0.25], [0, 0.75, 1, 0.25]] },
  { id: 'strip_3h', name: '3 Film', mode: 'picstrip', cells: [[0, 0, 0.333, 1], [0.333, 0, 0.334, 1], [0.667, 0, 0.333, 1]] },
  { id: 'strip_5v', name: '5 Story', mode: 'picstrip', cells: [[0, 0, 1, 0.2], [0, 0.2, 1, 0.2], [0, 0.4, 1, 0.2], [0, 0.6, 1, 0.2], [0, 0.8, 1, 0.2]] },
];

const RATIO_DIMS = {
  '4:5': [1080, 1350],
  '3:4': [1080, 1440],
  '1:1': [1080, 1080],
  '4:3': [1440, 1080],
  '2:3': [1080, 1620],
  '9:16': [1080, 1920],
};

// DOM refs
const vipBtn = document.getElementById('hub-vip-btn');
const vipLabel = document.getElementById('hub-vip-label');
const unlockCta = document.getElementById('hub-unlock-cta');
const meVipStatus = document.getElementById('me-vip-status');
const btnMeUnlock = document.getElementById('btn-me-unlock');
const checkoutModal = document.getElementById('hub-checkout-modal');
const toastEl = document.getElementById('hub-toast');
const installBtn = document.getElementById('hub-install-btn');
const searchInput = document.getElementById('hub-search-input');

let toastTimer = null;
let deferredPrompt = null;
let discoverFilter = 'trending';
let favLooks = new Set();
try {
  favLooks = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]'));
} catch {
  favLooks = new Set();
}

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
}

// ── Tab Navigation (Home | Discover | Collage | Me) ──
function switchTab(tab) {
  const views = ['home', 'discover', 'collage', 'me'];
  for (const v of views) {
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== tab);
  }
  document.querySelectorAll('#bottom-nav .bnav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tab === 'me') loadStats();
  if (tab === 'collage') ensureCollageLoaded();
}

document.querySelectorAll('#bottom-nav .bnav-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});
document.getElementById('btn-open-collage').addEventListener('click', () => switchTab('collage'));
document.getElementById('btn-see-all-looks').addEventListener('click', () => switchTab('discover'));

// ── VIP Status & Checkout ──
function setVipActive(active) {
  vipBtn.classList.toggle('active', active);
  if (active) {
    vipLabel.textContent = 'VIP Active';
    meVipStatus.textContent = 'Lifetime All-Access VIP Active ✓';
    btnMeUnlock.textContent = 'VIP Active Forever ✓';
  } else {
    vipLabel.textContent = '$1.99 VIP';
    meVipStatus.textContent = 'Free Tier • Zero Watermarks';
    btnMeUnlock.textContent = 'Unlock Lifetime VIP — $1.99';
  }
}

async function checkVipStatus() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('payment') === 'success') {
    const email = localStorage.getItem(PENDING_EMAIL_KEY) || '';
    if (email) {
      try {
        const cr = await fetch(`./api/claim-pass?email=${encodeURIComponent(email)}`);
        if (cr.ok) {
          const data = await cr.json();
          if (data?.pass_token) {
            localStorage.setItem(TOKEN_KEY, data.pass_token);
            localStorage.removeItem(PENDING_EMAIL_KEY);
            setVipActive(true);
            toast('Lifetime VIP confirmed for all 3 studios!');
            window.history.replaceState({}, '', window.location.pathname);
            return;
          }
        }
      } catch {
        // continue
      }
    }
    window.history.replaceState({}, '', window.location.pathname);
  }

  const tok = localStorage.getItem(TOKEN_KEY);
  if (!tok) return setVipActive(false);

  try {
    const r = await fetch(`./api/verify-pass?token=${encodeURIComponent(tok)}`);
    if (r.ok) {
      const d = await r.json();
      setVipActive(Boolean(d.valid));
      if (!d.valid) localStorage.removeItem(TOKEN_KEY);
      return;
    }
  } catch {
    // offline fallback
  }

  if (tok.startsWith('local_vip_')) {
    const exp = Number(tok.slice('local_vip_'.length));
    setVipActive(Number.isFinite(exp) && exp > Date.now() / 1000);
  } else {
    setVipActive(false);
  }
}

const openCheckout = () => checkoutModal.classList.remove('hidden');
vipBtn.addEventListener('click', openCheckout);
unlockCta.addEventListener('click', openCheckout);
btnMeUnlock.addEventListener('click', openCheckout);
document.getElementById('hub-close-checkout').addEventListener('click', () => checkoutModal.classList.add('hidden'));
checkoutModal.addEventListener('click', (e) => {
  if (e.target === checkoutModal) checkoutModal.classList.add('hidden');
});

document.getElementById('hub-checkout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('hub-email').value.trim();
  const btn = document.getElementById('hub-checkout-submit');
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Activating Lifetime VIP…';

  try {
    let res = await fetch('./api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, mode: 'auto' }),
    }).catch(() => null);

    if (!res || res.status === 404 || res.status === 405) {
      const exp = Math.floor(Date.now() / 1000) + LIFETIME_SECONDS;
      localStorage.setItem(TOKEN_KEY, `local_vip_${exp}`);
      localStorage.setItem('lumina_studio_local_passes', String(Number(localStorage.getItem('lumina_studio_local_passes') || '0') + 1));
    } else {
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.checkout_url) {
        localStorage.setItem(PENDING_EMAIL_KEY, email);
        window.location.href = data.checkout_url;
        return;
      }
      if (!res.ok || !data.pass_token) throw new Error(data.message || 'Checkout failed');
      localStorage.setItem(TOKEN_KEY, data.pass_token);
    }

    setVipActive(true);
    checkoutModal.classList.add('hidden');
    toast('All-Access Lifetime VIP unlocked forever!');
    loadStats();
  } catch (err) {
    toast(`Checkout error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
});

// ── Live Telemetry Stats (Inline inside Me tab) ──
async function loadStats() {
  try {
    const r = await fetch('./api/stats').catch(() => null);
    const d = (r && r.ok)
      ? await r.json()
      : {
          total_passes: Number(localStorage.getItem('lumina_studio_local_passes') || '0'),
          active_passes: localStorage.getItem(TOKEN_KEY) ? 1 : 0,
          revenue_usd: Number(localStorage.getItem('lumina_studio_local_passes') || '0') * 1.99,
          total_vip_exports: Number(localStorage.getItem('lumina_studio_local_exports') || '0'),
        };
    document.getElementById('hub-stat-passes').textContent = String(d.total_passes ?? 0);
    document.getElementById('hub-stat-active').textContent = String(d.active_passes ?? 0);
    document.getElementById('hub-stat-rev').textContent = `$${Number(d.revenue_usd ?? 0).toFixed(2)}`;
    document.getElementById('hub-stat-exports').textContent = String(d.total_vip_exports ?? 0);
  } catch {
    // ignore
  }
}
document.getElementById('hub-stats-btn').addEventListener('click', loadStats);

// ── Flash Filters Strip (Home) & Discover Feed (12 Viral Looks) ──
function renderFlashStrip() {
  const strip = document.getElementById('flash-filter-strip');
  strip.innerHTML = '';
  VIRAL_PRESETS.slice(0, 6).forEach((preset, idx) => {
    const a = document.createElement('a');
    a.className = 'flash-card';
    a.href = `./photo/?preset=${encodeURIComponent(preset.id)}`;
    const imgSrc = SAMPLE_PHOTOS[idx % SAMPLE_PHOTOS.length];
    const cssF = CSS_FILTER_MAP[preset.id] || 'none';
    a.innerHTML = `<img src="${imgSrc}" alt="${preset.name}" style="filter:${cssF}" loading="lazy"><div class="flash-meta"><strong>${preset.name}</strong><span>${preset.tag}</span></div>`;
    strip.appendChild(a);
  });
}

function renderDiscoverGrid() {
  const grid = document.getElementById('discover-grid');
  const q = (searchInput.value || '').trim().toLowerCase();
  grid.innerHTML = '';

  const items = VIRAL_PRESETS.filter((p) => {
    if (discoverFilter === 'favorites' && !favLooks.has(p.id)) return false;
    if (q && !(`${p.name} ${p.tag}`.toLowerCase().includes(q))) return false;
    return true;
  });

  if (!items.length) {
    grid.innerHTML = `<p style="grid-column:1/-1;color:#9a9aa6;font-size:13px;padding:18px 0;">${discoverFilter === 'favorites' ? 'Tap ★ on any look to save it here.' : 'No matching looks found.'}</p>`;
    return;
  }

  items.forEach((preset, idx) => {
    const card = document.createElement('article');
    card.className = 'look-card';
    const imgSrc = SAMPLE_PHOTOS[idx % SAMPLE_PHOTOS.length];
    const cssF = CSS_FILTER_MAP[preset.id] || 'none';
    const isFav = favLooks.has(preset.id);
    card.innerHTML = `
      <div class="look-media">
        <img src="${imgSrc}" alt="${preset.name}" style="filter:${cssF}" loading="lazy">
        <span class="look-badge">${preset.tag}</span>
      </div>
      <div class="look-footer">
        <div class="look-title">${preset.name}</div>
        <div class="look-actions">
          <button class="fav-btn ${isFav ? 'active' : ''}" type="button" aria-label="Favorite ${preset.name}">${isFav ? '★' : '☆'}</button>
          <a class="try-btn" href="./photo/?preset=${encodeURIComponent(preset.id)}"><span class="gem">♦</span><span>Try</span></a>
        </div>
      </div>
    `;
    card.querySelector('.fav-btn').addEventListener('click', () => {
      if (favLooks.has(preset.id)) favLooks.delete(preset.id);
      else favLooks.add(preset.id);
      localStorage.setItem(FAV_KEY, JSON.stringify([...favLooks]));
      renderDiscoverGrid();
    });
    grid.appendChild(card);
  });
}

document.querySelectorAll('#discover-tabs .subtab-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    discoverFilter = btn.dataset.filter;
    document.querySelectorAll('#discover-tabs .subtab-pill').forEach((b) => b.classList.toggle('active', b === btn));
    renderDiscoverGrid();
  });
});

// Live Search filtering across Quick Tools & Discover
searchInput.addEventListener('input', () => {
  const q = (searchInput.value || '').trim().toLowerCase();
  document.querySelectorAll('#quick-tools-grid .icon-action').forEach((el) => {
    const hay = `${el.textContent} ${el.dataset.search || ''}`.toLowerCase();
    el.classList.toggle('hidden', Boolean(q && !hay.includes(q)));
  });
  renderDiscoverGrid();
});

// ── Interactive Multi-Photo Instagram Scale Template & PicStrip Studio ──
const collageCanvas = document.getElementById('collage-canvas');
const collageCtx = collageCanvas.getContext('2d');
const collageDimBadge = document.getElementById('collage-dim-badge');
const collageTrayEl = document.getElementById('collage-photo-tray');
const collageSlotInput = document.getElementById('collage-slot-input');

let collageLoaded = false;
let collageEntries = []; // [{ img: HTMLImageElement, src: string }]
let collageMode = 'templates';
let collageRatio = '4:5';
let collageLayoutId = 'top3_hero';
let collagePad = 18;
let collageGap = 12;
let collageRadius = 10;
let collageBg = '#000000';
let collageFilter = 'none';
let collageFormat = 'jpg';
let pendingSlotIdx = -1;

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = src;
  });
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCover(ctx, img, dx, dy, dw, dh) {
  const ir = img.width / Math.max(1, img.height);
  const dr = dw / Math.max(1, dh);
  let sx = 0; let sy = 0; let sw = img.width; let sh = img.height;
  if (ir > dr) {
    sw = img.height * dr;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / dr;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function getLayoutCellsRects(W, H) {
  const layout = COLLAGE_LAYOUTS.find((l) => l.id === collageLayoutId) || COLLAGE_LAYOUTS[0];
  const innerW = Math.max(64, W - collagePad * 2);
  const innerH = Math.max(64, H - collagePad * 2);
  const g = collageGap;
  return layout.cells.map(([cx, cy, cw, ch], i) => ({
    slot: i,
    x: Math.round(collagePad + cx * innerW + g / 2),
    y: Math.round(collagePad + cy * innerH + g / 2),
    w: Math.max(16, Math.round(cw * innerW - g)),
    h: Math.max(16, Math.round(ch * innerH - g)),
  }));
}

function renderCollageTray() {
  if (!collageTrayEl) return;
  collageTrayEl.innerHTML = '';
  collageEntries.forEach((entry, idx) => {
    const chip = document.createElement('div');
    chip.className = 'tray-thumb';
    chip.innerHTML = `<img src="${entry.src}" alt="Photo ${idx + 1}"><span class="tray-idx">${idx + 1}</span><button class="tray-remove" type="button" title="Remove photo">&times;</button>`;
    chip.querySelector('.tray-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      if (collageEntries.length <= 1) return toast('Keep at least 1 photo in the template.');
      collageEntries.splice(idx, 1);
      renderCollageTray();
      renderCollage();
    });
    collageTrayEl.appendChild(chip);
  });
}

function renderCollage() {
  const [W, H] = RATIO_DIMS[collageRatio] || [1080, 1350];
  collageCanvas.width = W;
  collageCanvas.height = H;
  collageCtx.filter = 'none';
  collageCtx.fillStyle = collageBg;
  collageCtx.fillRect(0, 0, W, H);

  if (collageDimBadge) {
    collageDimBadge.textContent = `${W}×${H} • ${collageRatio} • ${collageEntries.length}P`;
  }
  if (!collageEntries.length) return;

  const rects = getLayoutCellsRects(W, H);
  const cssFilter = collageFilter !== 'none' ? (CSS_FILTER_MAP[collageFilter] || 'none') : 'none';
  for (const r of rects) {
    const entry = collageEntries[r.slot % collageEntries.length];
    collageCtx.save();
    drawRoundedRect(collageCtx, r.x, r.y, r.w, r.h, collageRadius);
    collageCtx.clip();
    collageCtx.filter = cssFilter;
    drawCover(collageCtx, entry.img, r.x, r.y, r.w, r.h);
    collageCtx.filter = 'none';
    collageCtx.restore();
  }
}

function makeLayoutSvg(cells) {
  const rects = cells.map(([x, y, w, h]) =>
    `<rect x="${(x * 32 + 2).toFixed(1)}" y="${(y * 32 + 2).toFixed(1)}" width="${(w * 32 - 3).toFixed(1)}" height="${(h * 32 - 3).toFixed(1)}" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/>`
  ).join('');
  return `<svg width="36" height="36" viewBox="0 0 36 36">${rects}</svg>`;
}

function renderLayoutGrid() {
  const grid = document.getElementById('collage-layout-grid');
  grid.innerHTML = '';
  const list = COLLAGE_LAYOUTS.filter((l) => collageMode === 'templates' ? l.mode === 'templates' : l.mode === 'picstrip');
  for (const l of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `layout-card ${l.id === collageLayoutId ? 'active' : ''}`;
    btn.title = `${l.name} (${l.cells.length} photos)`;
    btn.innerHTML = `${makeLayoutSvg(l.cells)}<span class="layout-slot-tag">${l.cells.length}P</span><span class="layout-gem">♦</span>`;
    btn.addEventListener('click', () => {
      collageLayoutId = l.id;
      renderLayoutGrid();
      renderCollage();
    });
    grid.appendChild(btn);
  }
}

async function ensureCollageLoaded() {
  if (collageLoaded) {
    renderCollageTray();
    renderCollage();
    return;
  }
  collageLoaded = true;
  try {
    const imgs = await Promise.all(SAMPLE_PHOTOS.map(loadImg));
    collageEntries = imgs.map((img, i) => ({ img, src: SAMPLE_PHOTOS[i] }));
  } catch {
    collageEntries = [];
  }
  renderLayoutGrid();
  renderCollageTray();
  renderCollage();
}

// Tap any photo cell on the canvas to replace that exact photo!
collageCanvas.addEventListener('click', (e) => {
  if (!collageEntries.length) return;
  const rect = collageCanvas.getBoundingClientRect();
  const cx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * collageCanvas.width;
  const cy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * collageCanvas.height;
  const cells = getLayoutCellsRects(collageCanvas.width, collageCanvas.height);
  const hit = cells.find((c) => cx >= c.x && cx <= c.x + c.w && cy >= c.y && cy <= c.y + c.h);
  if (!hit) return;
  pendingSlotIdx = hit.slot;
  collageSlotInput.click();
});

collageSlotInput.addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f || pendingSlotIdx < 0) return;
  try {
    const url = URL.createObjectURL(f);
    const img = await loadImg(url);
    while (collageEntries.length <= pendingSlotIdx) {
      const seed = collageEntries[collageEntries.length % Math.max(1, collageEntries.length)];
      if (!seed) break;
      collageEntries.push({ img: seed.img, src: seed.src });
    }
    collageEntries[pendingSlotIdx] = { img, src: url };
    renderCollageTray();
    renderCollage();
    toast(`Replaced cell #${pendingSlotIdx + 1}!`);
  } catch {
    toast('Could not load replacement photo.');
  }
  pendingSlotIdx = -1;
});

document.querySelectorAll('#collage-mode-tabs .mode-tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    collageMode = btn.dataset.mode;
    document.querySelectorAll('#collage-mode-tabs .mode-tab').forEach((b) => b.classList.toggle('active', b === btn));
    const first = COLLAGE_LAYOUTS.find((l) => l.mode === collageMode);
    if (first) collageLayoutId = first.id;
    renderLayoutGrid();
    renderCollage();
  });
});

document.querySelectorAll('#collage-ratio-row .ratio-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    collageRatio = btn.dataset.ratio;
    document.querySelectorAll('#collage-ratio-row .ratio-pill').forEach((b) => b.classList.toggle('active', b === btn));
    renderCollage();
  });
});

document.getElementById('sl-collage-pad').addEventListener('input', (e) => {
  collagePad = Number(e.target.value) || 0;
  renderCollage();
});
document.getElementById('sl-collage-gap').addEventListener('input', (e) => {
  collageGap = Number(e.target.value) || 0;
  renderCollage();
});
document.getElementById('sl-collage-radius').addEventListener('input', (e) => {
  collageRadius = Number(e.target.value) || 0;
  renderCollage();
});
document.getElementById('select-collage-filter').addEventListener('change', (e) => {
  collageFilter = e.target.value;
  renderCollage();
});
document.getElementById('select-collage-format').addEventListener('change', (e) => {
  collageFormat = e.target.value;
});
document.getElementById('btn-collage-shuffle').addEventListener('click', () => {
  if (collageEntries.length < 2) return;
  collageEntries.push(collageEntries.shift());
  renderCollageTray();
  renderCollage();
  toast('Shuffled photo order!');
});
document.querySelectorAll('#collage-bg-group .bg-dot').forEach((dot) => {
  dot.addEventListener('click', () => {
    collageBg = dot.dataset.bg;
    document.querySelectorAll('#collage-bg-group .bg-dot').forEach((d) => d.classList.toggle('active', d === dot));
    renderCollage();
  });
});

const collageFileInput = document.getElementById('collage-file-input');
document.getElementById('btn-collage-upload').addEventListener('click', () => collageFileInput.click());
collageFileInput.addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])].slice(0, 9);
  if (!files.length) return;
  try {
    const loaded = [];
    for (const f of files) {
      const url = URL.createObjectURL(f);
      loaded.push({ img: await loadImg(url), src: url });
    }
    collageEntries = loaded;
    // Automatically select a layout matching the uploaded photo count!
    const match = COLLAGE_LAYOUTS.find((l) => l.cells.length >= loaded.length && l.mode === collageMode)
      || COLLAGE_LAYOUTS.find((l) => l.cells.length >= loaded.length);
    if (match) {
      collageMode = match.mode;
      collageLayoutId = match.id;
      document.querySelectorAll('#collage-mode-tabs .mode-tab').forEach((b) => b.classList.toggle('active', b.dataset.mode === collageMode));
      renderLayoutGrid();
    }
    renderCollageTray();
    renderCollage();
    toast(`Loaded ${loaded.length} photo(s) at ${RATIO_DIMS[collageRatio].join('×')} IG scale!`);
  } catch {
    toast('Could not load one of the images.');
  }
  e.target.value = '';
});

document.getElementById('btn-collage-save').addEventListener('click', () => {
  renderCollage();
  const mime = collageFormat === 'png' ? 'image/png' : (collageFormat === 'webp' ? 'image/webp' : 'image/jpeg');
  const ext = collageFormat === 'png' ? 'png' : (collageFormat === 'webp' ? 'webp' : 'jpg');
  collageCanvas.toBlob((blob) => {
    if (!blob) return toast('Save failed.');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lumina-ig-${collageRatio.replace(':', 'x')}-${collageCanvas.width}x${collageCanvas.height}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(`Saved ${collageCanvas.width}×${collageCanvas.height} ${ext.toUpperCase()} for Instagram!`);
  }, mime, 0.94);
});

// ── PWA Install & Service Worker ──
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
});
installBtn.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
  } else {
    toast('Use Share → "Add to Home Screen" to install Lumina Studio.');
  }
});

// Boot (+ optional ?tab=collage|discover|me deep-link)
renderFlashStrip();
renderDiscoverGrid();
initI18n();
checkVipStatus();
(() => {
  const t = new URLSearchParams(window.location.search).get('tab');
  if (t && ['home', 'discover', 'collage', 'me'].includes(t)) {
    switchTab(t);
  }
})();
