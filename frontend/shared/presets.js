/**
 * Lumina Studio — Shared Viral Presets, Social Templates (IG/FB/TikTok/YT),
 * Megapixel Dimension Calculator, Social Framing & Client OCR Zone Scanner.
 */

export const VIRAL_PRESETS = [
  {
    id: 'teal_orange',
    name: 'Teal & Orange',
    tag: 'Blockbuster',
    swatch: 'linear-gradient(135deg,#0891b2,#f97316)',
    photo: { shadow_lift: 0.58, denoise: 0.45, clarity: 0.35, warmth: 0.12, contrast: 0.28, rig_id: 'sunset_rim', light_intensity: 0.9, ambient_dim: 0.42, bokeh_blur: 0.55, film_lut: 'cinestill_800t', ocr_crisp: 0.25 },
    video: { shadowLift: 0.52, exposure: 0.1, contrast: 0.28, saturation: 0.22, warmth: 0.14, clarity: 0.32, lut: 'teal_orange', halation: 0.25, spotlight: 0.35, grain: 0.08, ocrCrisp: 0.2 },
  },
  {
    id: 'fuji_chrome',
    name: 'Fuji Classic Chrome',
    tag: 'Street Film',
    swatch: 'linear-gradient(135deg,#334155,#d6c7a1)',
    photo: { shadow_lift: 0.42, denoise: 0.35, clarity: 0.42, warmth: 0.06, contrast: 0.22, rig_id: 'rembrandt_soft', light_intensity: 0.65, ambient_dim: 0.28, bokeh_blur: 0.38, film_lut: 'portra_400', ocr_crisp: 0.35 },
    video: { shadowLift: 0.38, exposure: -0.04, contrast: 0.24, saturation: -0.14, warmth: 0.10, clarity: 0.42, lut: 'kodak_2383', halation: 0.15, spotlight: 0.22, grain: 0.16, ocrCrisp: 0.3 },
  },
  {
    id: 'portra_400',
    name: 'Kodak Portra 400',
    tag: 'Warm Skin',
    swatch: 'linear-gradient(135deg,#f5c79e,#b4835a)',
    photo: { shadow_lift: 0.72, denoise: 0.42, clarity: 0.22, warmth: 0.22, contrast: 0.10, rig_id: 'golden_hour', light_intensity: 0.72, ambient_dim: 0.22, bokeh_blur: 0.62, film_lut: 'portra_400', ocr_crisp: 0.15 },
    video: { shadowLift: 0.68, exposure: 0.18, contrast: 0.10, saturation: 0.06, warmth: 0.22, clarity: 0.20, lut: 'golden_vlog', halation: 0.30, spotlight: 0.20, grain: 0.14, ocrCrisp: 0.12 },
  },
  {
    id: 'cinestill_800t',
    name: 'Cinestill 800T',
    tag: 'Night Halation',
    swatch: 'linear-gradient(135deg,#0f172a,#ef4444)',
    photo: { shadow_lift: 0.62, denoise: 0.62, clarity: 0.30, warmth: -0.14, contrast: 0.26, rig_id: 'moonlight_cool', light_intensity: 0.92, ambient_dim: 0.56, bokeh_blur: 0.78, film_lut: 'cinestill_800t', ocr_crisp: 0.22 },
    video: { shadowLift: 0.60, exposure: 0.08, contrast: 0.24, saturation: 0.18, warmth: -0.14, clarity: 0.28, lut: 'teal_orange', halation: 0.78, spotlight: 0.42, grain: 0.22, ocrCrisp: 0.18 },
  },
  {
    id: 'tokyo_cyber',
    name: 'Tokyo Cyberpunk',
    tag: 'Neon Viral',
    swatch: 'linear-gradient(135deg,#06b6d4,#ec4899)',
    photo: { shadow_lift: 0.54, denoise: 0.58, clarity: 0.45, warmth: -0.18, contrast: 0.34, rig_id: 'neon_cyber', light_intensity: 1.15, ambient_dim: 0.62, bokeh_blur: 0.72, film_lut: 'cinestill_800t', ocr_crisp: 0.32 },
    video: { shadowLift: 0.56, exposure: 0.12, contrast: 0.32, saturation: 0.38, warmth: -0.18, clarity: 0.38, lut: 'cyber_neon', halation: 0.62, spotlight: 0.45, grain: 0.14, ocrCrisp: 0.28 },
  },
  {
    id: 'dark_moody',
    name: 'Dark Moody Film',
    tag: 'Aesthetic',
    swatch: 'linear-gradient(135deg,#111827,#78716c)',
    photo: { shadow_lift: 0.26, denoise: 0.50, clarity: 0.32, warmth: 0.08, contrast: 0.38, rig_id: 'rembrandt_soft', light_intensity: 0.85, ambient_dim: 0.68, bokeh_blur: 0.66, film_lut: 'leica_bw', ocr_crisp: 0.20 },
    video: { shadowLift: 0.24, exposure: -0.22, contrast: 0.38, saturation: -0.26, warmth: 0.06, clarity: 0.30, lut: 'noir_bw', halation: 0.18, spotlight: 0.58, grain: 0.20, ocrCrisp: 0.18 },
  },
  {
    id: 'old_money',
    name: 'Old Money Paris',
    tag: 'Editorial',
    swatch: 'linear-gradient(135deg,#d6d3d1,#785c42)',
    photo: { shadow_lift: 0.48, denoise: 0.36, clarity: 0.28, warmth: 0.16, contrast: 0.14, rig_id: 'rembrandt_soft', light_intensity: 0.62, ambient_dim: 0.32, bokeh_blur: 0.50, film_lut: 'portra_400', ocr_crisp: 0.22 },
    video: { shadowLift: 0.44, exposure: 0.04, contrast: 0.16, saturation: -0.18, warmth: 0.18, clarity: 0.24, lut: 'kodak_2383', halation: 0.22, spotlight: 0.30, grain: 0.15, ocrCrisp: 0.16 },
  },
  {
    id: 'kdrama_glow',
    name: 'K-Drama Soft Glow',
    tag: 'Portrait',
    swatch: 'linear-gradient(135deg,#fde2e4,#fcd5ce)',
    photo: { shadow_lift: 0.86, denoise: 0.55, clarity: 0.10, warmth: 0.12, contrast: -0.02, rig_id: 'golden_hour', light_intensity: 0.68, ambient_dim: 0.14, bokeh_blur: 0.72, film_lut: 'portra_400', ocr_crisp: 0.0 },
    video: { shadowLift: 0.78, exposure: 0.26, contrast: -0.04, saturation: 0.04, warmth: 0.12, clarity: 0.08, lut: 'golden_vlog', halation: 0.48, spotlight: 0.22, grain: 0.04, ocrCrisp: 0.0 },
  },
  {
    id: 'xiaohongshu',
    name: 'Xiaohongshu Clean',
    tag: 'Bright IG',
    swatch: 'linear-gradient(135deg,#f8fafc,#bae6fd)',
    photo: { shadow_lift: 0.92, denoise: 0.48, clarity: 0.36, warmth: -0.06, contrast: 0.08, rig_id: 'rembrandt_soft', light_intensity: 0.75, ambient_dim: 0.10, bokeh_blur: 0.42, film_lut: 'none', ocr_crisp: 0.40 },
    video: { shadowLift: 0.84, exposure: 0.32, contrast: 0.06, saturation: 0.08, warmth: -0.06, clarity: 0.38, lut: 'none', halation: 0.12, spotlight: 0.15, grain: 0.0, ocrCrisp: 0.35 },
  },
  {
    id: 'vintage_90s',
    name: 'Vintage 90s Cam',
    tag: 'Retro VHS',
    swatch: 'linear-gradient(135deg,#ca8a04,#4d7c0f)',
    photo: { shadow_lift: 0.50, denoise: 0.20, clarity: 0.18, warmth: 0.26, contrast: 0.20, rig_id: 'golden_hour', light_intensity: 0.55, ambient_dim: 0.26, bokeh_blur: 0.28, film_lut: 'portra_400', ocr_crisp: 0.05 },
    video: { shadowLift: 0.48, exposure: 0.04, contrast: 0.20, saturation: -0.08, warmth: 0.28, clarity: 0.12, lut: 'kodak_2383', halation: 0.42, spotlight: 0.28, grain: 0.38, ocrCrisp: 0.0 },
  },
  {
    id: 'golden_vlog',
    name: 'Golden Sunset Vlog',
    tag: 'TikTok Hit',
    swatch: 'linear-gradient(135deg,#f59e0b,#fde68a)',
    photo: { shadow_lift: 0.74, denoise: 0.44, clarity: 0.30, warmth: 0.30, contrast: 0.18, rig_id: 'golden_hour', light_intensity: 0.98, ambient_dim: 0.34, bokeh_blur: 0.58, film_lut: 'portra_400', ocr_crisp: 0.20 },
    video: { shadowLift: 0.66, exposure: 0.20, contrast: 0.18, saturation: 0.20, warmth: 0.28, clarity: 0.26, lut: 'golden_vlog', halation: 0.45, spotlight: 0.32, grain: 0.08, ocrCrisp: 0.18 },
  },
  {
    id: 'ocr_crisp',
    name: 'OCR Ultra-Crisp HD',
    tag: 'Text / Detail',
    swatch: 'linear-gradient(135deg,#0f172a,#22d3ee)',
    photo: { shadow_lift: 0.78, denoise: 0.62, clarity: 0.85, warmth: 0.0, contrast: 0.32, rig_id: 'rembrandt_soft', light_intensity: 0.50, ambient_dim: 0.0, bokeh_blur: 0.0, film_lut: 'none', ocr_crisp: 0.92 },
    video: { shadowLift: 0.70, exposure: 0.16, contrast: 0.30, saturation: 0.04, warmth: 0.0, clarity: 0.82, lut: 'none', halation: 0.0, spotlight: 0.0, grain: 0.0, ocrCrisp: 0.92 },
  },
];

export const SOCIAL_TEMPLATES = [
  { id: 'original', name: 'Original Ratio', short: 'Original', platform: 'Source', ratio: null, defaultW: 0, defaultH: 0, safeMode: 'none' },
  { id: 'ig_post_4x5', name: 'IG Post 4:5 (1080×1350)', short: 'IG 4:5', platform: 'Instagram', ratio: 4 / 5, defaultW: 1080, defaultH: 1350, safeMode: 'ig_post' },
  { id: 'ig_square_1x1', name: 'IG Square 1:1 (1080×1080)', short: 'IG 1:1', platform: 'Instagram', ratio: 1.0, defaultW: 1080, defaultH: 1080, safeMode: 'ig_post' },
  { id: 'ig_reels_9x16', name: 'IG Reels / TikTok 9:16', short: 'Reels 9:16', platform: 'TikTok/IG', ratio: 9 / 16, defaultW: 1080, defaultH: 1920, safeMode: 'reels' },
  { id: 'fb_post_191', name: 'Facebook Post 1.91:1', short: 'FB Post', platform: 'Facebook', ratio: 1200 / 630, defaultW: 1200, defaultH: 630, safeMode: 'none' },
  { id: 'fb_cover', name: 'Facebook Cover (1640×624)', short: 'FB Cover', platform: 'Facebook', ratio: 1640 / 624, defaultW: 1640, defaultH: 624, safeMode: 'fb_cover' },
  { id: 'yt_16x9', name: 'YouTube 16:9 (1920/4K)', short: 'YT 16:9', platform: 'YouTube', ratio: 16 / 9, defaultW: 1920, defaultH: 1080, safeMode: 'none' },
  { id: 'cinema_239', name: 'Cinema 2.39:1 Scope', short: 'Cinema 2.39', platform: 'Film', ratio: 2.39, defaultW: 1920, defaultH: 804, safeMode: 'cinema' },
];

export const SOCIAL_FRAMES = [
  { id: 'none', name: 'None (Full Bleed)' },
  { id: 'ig_minimal', name: 'IG Minimal White Border' },
  { id: 'polaroid', name: 'Polaroid Caption Frame' },
  { id: 'cinema_bar', name: 'Cinema Matte Frame' },
];

export const PHOTO_MP_PRESETS = [
  { id: 'auto', label: 'Auto (Free HD / VIP 4K)', mp: 0, vipOnly: false },
  { id: '1', label: '1.0 MP (Web Fast)', mp: 1.0, vipOnly: false },
  { id: '2', label: '2.1 MP (Full HD)', mp: 2.1, vipOnly: false },
  { id: '4', label: '4.0 MP (QHD Free Max)', mp: 4.0, vipOnly: false },
  { id: '8.3', label: '8.3 MP (4K UHD ★)', mp: 8.3, vipOnly: true },
  { id: '12', label: '12.0 MP (Pro DSLR ★)', mp: 12.0, vipOnly: true },
  { id: '24', label: '24.0 MP (Studio Print ★)', mp: 24.0, vipOnly: true },
  { id: 'custom', label: 'Custom W × H px', mp: -1, vipOnly: false },
];

export const VIDEO_MP_PRESETS = [
  { id: 'auto', label: 'Auto (HD / VIP 4K)', mp: 0, vipOnly: false },
  { id: '0.9', label: '0.9 MP (720p Fast)', mp: 0.92, vipOnly: false },
  { id: '2.1', label: '2.1 MP (1080p FHD)', mp: 2.07, vipOnly: false },
  { id: '3.7', label: '3.7 MP (1440p 2K)', mp: 3.69, vipOnly: false },
  { id: '8.3', label: '8.3 MP (4K UHD ★)', mp: 8.29, vipOnly: true },
  { id: 'custom', label: 'Custom W × H px', mp: -1, vipOnly: false },
];

const TEMPLATE_BY_ID = Object.fromEntries(SOCIAL_TEMPLATES.map((t) => [t.id, t]));

function evenClamp(n, minVal = 64, maxVal = 6400) {
  const clamped = Math.max(minVal, Math.min(maxVal, Math.round(n)));
  return clamped % 2 === 0 ? clamped : Math.max(minVal, clamped - 1);
}

export function getTemplateById(id) {
  if (!id) return TEMPLATE_BY_ID.original;
  const alias = { '9:16': 'ig_reels_9x16', '16:9': 'yt_16x9', '2.39:1': 'cinema_239' };
  return TEMPLATE_BY_ID[alias[id] || id] || TEMPLATE_BY_ID.original;
}

export function computeExactDimensions({
  srcW = 1280,
  srcH = 720,
  templateId = 'original',
  targetMp = 0,
  customW = 0,
  customH = 0,
  defaultLongEdge = 1920,
  maxLongEdge = 6400,
} = {}) {
  const tpl = getTemplateById(templateId);
  const ratio = tpl.ratio || (Math.max(1, srcW) / Math.max(1, srcH));

  let w;
  let h;
  if (Number(customW) >= 64 && Number(customH) >= 64) {
    w = Number(customW);
    h = Number(customH);
  } else if (Number(targetMp) > 0.05) {
    const pixels = Number(targetMp) * 1_000_000;
    h = Math.sqrt(pixels / ratio);
    w = h * ratio;
  } else if (tpl.defaultW > 0 && tpl.defaultH > 0) {
    const scale = Math.min(maxLongEdge / Math.max(tpl.defaultW, tpl.defaultH), defaultLongEdge >= 3840 ? (defaultLongEdge / Math.max(tpl.defaultW, tpl.defaultH)) : 1.0);
    w = tpl.defaultW * Math.max(1, scale);
    h = tpl.defaultH * Math.max(1, scale);
    if (Math.max(w, h) > maxLongEdge) {
      const ds = maxLongEdge / Math.max(w, h);
      w *= ds;
      h *= ds;
    }
  } else {
    if (ratio >= 1) {
      w = defaultLongEdge;
      h = w / ratio;
    } else {
      h = defaultLongEdge;
      w = h * ratio;
    }
  }

  const maxSide = Math.max(w, h);
  if (maxSide > maxLongEdge) {
    const s = maxLongEdge / maxSide;
    w *= s;
    h *= s;
  }

  const outW = evenClamp(w, 64, maxLongEdge);
  const outH = evenClamp(h, 64, maxLongEdge);
  const megapixels = Number(((outW * outH) / 1_000_000).toFixed(2));
  return { width: outW, height: outH, megapixels };
}

export function drawSocialFrameOnCanvas(srcCanvas, frameStyle = 'none', labelText = '') {
  if (!frameStyle || frameStyle === 'none') return srcCanvas;
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  let padTop = 0;
  let padSide = 0;
  let padBot = 0;
  let bg = '#ffffff';

  if (frameStyle === 'ig_minimal') {
    const p = Math.max(10, Math.round(Math.min(w, h) * 0.04));
    padTop = p; padSide = p; padBot = p; bg = '#fafafa';
  } else if (frameStyle === 'polaroid') {
    const p = Math.max(14, Math.round(Math.min(w, h) * 0.045));
    padTop = p; padSide = p; padBot = Math.round(p * 3.1); bg = '#f8f7f3';
  } else if (frameStyle === 'cinema_bar') {
    const p = Math.max(16, Math.round(h * 0.095));
    padTop = p; padSide = 0; padBot = p; bg = '#050608';
  } else {
    return srcCanvas;
  }

  out.width = w + padSide * 2;
  out.height = h + padTop + padBot;
  const ctx = out.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(srcCanvas, padSide, padTop, w, h);

  if (frameStyle === 'polaroid' && labelText) {
    ctx.fillStyle = '#27272a';
    const fs = Math.max(14, Math.round(padBot * 0.24));
    ctx.font = `600 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, out.width / 2, padTop + h + padBot / 2);
  }
  return out;
}

/**
 * Pure-JS Canvas2D OCR/detail zone scanner (client fallback when offline/static).
 */
export function scanCanvasOcrZones(sourceEl) {
  const sw = sourceEl.naturalWidth || sourceEl.videoWidth || sourceEl.width || 640;
  const sh = sourceEl.naturalHeight || sourceEl.videoHeight || sourceEl.height || 360;
  const maxSide = 320;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(32, Math.round(sw * scale));
  const h = Math.max(32, Math.round(sh * scale));

  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(sourceEl, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const gray = new Float32Array(w * h);
  let lumaSum = 0;
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    const g = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    gray[i] = g;
    lumaSum += g;
  }

  let lapVarSum = 0;
  const cols = 8;
  const rows = 6;
  const cw = w / cols;
  const ch = h / rows;
  const cells = [];

  for (let ry = 0; ry < rows; ry += 1) {
    for (let rx = 0; rx < cols; rx += 1) {
      const x0 = Math.max(1, Math.floor(rx * cw));
      const x1 = Math.min(w - 2, Math.floor((rx + 1) * cw));
      const y0 = Math.max(1, Math.floor(ry * ch));
      const y1 = Math.min(h - 2, Math.floor((ry + 1) * ch));
      let edgeSum = 0;
      let count = 0;
      for (let y = y0; y <= y1; y += 2) {
        for (let x = x0; x <= x1; x += 2) {
          const i = y * w + x;
          const lap = Math.abs(4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w]);
          edgeSum += lap;
          lapVarSum += lap * lap;
          count += 1;
        }
      }
      const avgEdge = count ? edgeSum / count : 0;
      cells.push({ rx, ry, x: x0 / w, y: y0 / h, w: (x1 - x0) / w, h: (y1 - y0) / h, score: avgEdge });
    }
  }

  cells.sort((a, b) => b.score - a.score);
  const topCells = cells.filter((c) => c.score > 14).slice(0, 8);
  const maxScore = Math.max(1, cells[0]?.score || 1);
  const zones = topCells.map((c, idx) => ({
    x: Number(c.x.toFixed(3)),
    y: Number(c.y.toFixed(3)),
    w: Number(c.w.toFixed(3)),
    h: Number(c.h.toFixed(3)),
    sharpness: Math.min(100, Math.round((c.score / Math.max(30, maxScore)) * 100)),
    label: `Z${idx + 1}`,
  }));

  const rmsLap = Math.sqrt(lapVarSum / Math.max(1, (w * h) / 4));
  const sharpnessScore = Math.min(100, Math.round((rmsLap / 48) * 100));

  return {
    ok: true,
    width: sw,
    height: sh,
    megapixels: Number(((sw * sh) / 1_000_000).toFixed(2)),
    avg_luma: Math.round(lumaSum / Math.max(1, w * h)),
    sharpness_score: sharpnessScore,
    zones,
    engine: 'client-canvas',
  };
}
