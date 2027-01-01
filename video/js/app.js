/**
 * CineGrade — Video Cinema Studio Controller (Module 3 of Lumina Studio)
 */

import { VideoShaderEngine } from './video-shader.js';
import { VideoAudioEngine } from './video-audio.js';
import { exportGradedVideo } from './exporter.js';
import { VideoCheckoutManager } from './checkout.js';

const DEFAULT_STATE = {
  shadowLift: 0.55,
  exposure: 0.15,
  contrast: 0.18,
  saturation: 0.14,
  warmth: 0.08,
  clarity: 0.25,
  lut: 'cyber_neon',
  halation: 0.35,
  spotlight: 0.30,
  spotX: 0.50,
  spotY: 0.44,
  grain: 0.12,
  voiceClean: 0.60,
  voiceBoost: 0.45,
  studioAudio: false,
  aspect: 'original',
  viewMode: 'split',
  splitX: 0.50,
  speed: 1.0,
  loop: true,
};

const state = { ...DEFAULT_STATE };
let samples = [];
let activeSampleId = null;
let duration = 4.0;
let trimStart = 0.0;
let trimEnd = 4.0;
let useFallbackCanvas = false;
let fallbackPlaying = true;
let fallbackTime = 0;
let lastFrameTs = performance.now();
let currentObjectUrl = null;
let exportAbort = null;
let toastTimer = null;

// DOM refs
const videoEl = document.getElementById('source-video');
const canvasEl = document.getElementById('video-canvas');
const viewportEl = document.getElementById('viewport');
const sourceBadgeEl = document.getElementById('source-badge');
const sampleStripEl = document.getElementById('sample-strip');
const splitLineEl = document.getElementById('split-line');
const spotOrbEl = document.getElementById('spot-orb');
const tagBeforeEl = document.getElementById('tag-before');
const tagAfterEl = document.getElementById('tag-after');

const btnPlay = document.getElementById('btn-play');
const btnLoop = document.getElementById('btn-loop');
const btnMute = document.getElementById('btn-mute');
const speedSelect = document.getElementById('speed-select');
const timecodeEl = document.getElementById('timecode-display');
const trimTrackEl = document.getElementById('trim-track');
const trimRangeEl = document.getElementById('trim-range');
const trimPlayheadEl = document.getElementById('trim-playhead');
const trimInSlider = document.getElementById('trim-in-slider');
const trimOutSlider = document.getElementById('trim-out-slider');
const trimSummaryEl = document.getElementById('trim-summary');

const exportOverlayEl = document.getElementById('export-overlay');
const exportOverlayTitleEl = document.getElementById('export-overlay-title');
const exportProgressFillEl = document.getElementById('export-progress-fill');
const exportProgressTextEl = document.getElementById('export-progress-text');
const btnCancelExport = document.getElementById('btn-cancel-export');
const toastEl = document.getElementById('toast-el');

// Offscreen procedural fallback canvas (used only if browser cannot decode WebM demo)
const fallbackCanvas = document.createElement('canvas');
fallbackCanvas.width = 640;
fallbackCanvas.height = 360;
const fallbackCtx = fallbackCanvas.getContext('2d');

const shader = new VideoShaderEngine(canvasEl);
const audioEngine = new VideoAudioEngine(videoEl);

function showToast(msg, kind = 'info') {
  toastEl.textContent = msg;
  toastEl.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3400);
}

const checkout = new VideoCheckoutManager({
  vipBadgeEl: document.getElementById('vip-badge'),
  vipBadgeTextEl: document.getElementById('vip-badge-text'),
  exportVipBtnEl: document.getElementById('btn-export-vip'),
  exportVipTextEl: document.getElementById('export-vip-text'),
  checkoutModalEl: document.getElementById('checkout-modal'),
  checkoutFormEl: document.getElementById('checkout-form'),
  checkoutEmailEl: document.getElementById('checkout-email'),
  checkoutSubmitEl: document.getElementById('checkout-submit'),
  closeCheckoutEl: document.getElementById('close-checkout'),
  statsModalEl: document.getElementById('stats-modal'),
  openStatsEl: document.getElementById('btn-stats'),
  closeStatsEl: document.getElementById('close-stats'),
  refreshStatsEl: document.getElementById('refresh-stats'),
  onToast: showToast,
});

function fmtTime(sec) {
  const s = Math.max(0, sec);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

function syncCanvasResolution() {
  const srcW = useFallbackCanvas ? fallbackCanvas.width : (videoEl.videoWidth || 640);
  const srcH = useFallbackCanvas ? fallbackCanvas.height : (videoEl.videoHeight || 360);
  let outW = srcW;
  let outH = srcH;
  if (state.aspect === '9:16') {
    outH = Math.max(srcH, 720);
    outW = Math.round(outH * (9 / 16));
  } else if (state.aspect === '16:9') {
    outW = Math.max(srcW, 960);
    outH = Math.round(outW * (9 / 16));
  }
  if (canvasEl.width !== outW || canvasEl.height !== outH) {
    canvasEl.width = outW;
    canvasEl.height = outH;
  }
}

function drawProceduralFallback(t) {
  const w = fallbackCanvas.width;
  const h = fallbackCanvas.height;
  const g = fallbackCtx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#090d1a');
  g.addColorStop(0.65, '#12192d');
  g.addColorStop(1, '#08090c');
  fallbackCtx.fillStyle = g;
  fallbackCtx.fillRect(0, 0, w, h);

  // Moving neon bokeh orbs
  const orbs = [
    { c: 'rgba(255,180,70,0.85)', y: 0.56, r: 22, s: 0.25, o: 0.1 },
    { c: 'rgba(40,220,255,0.8)', y: 0.44, r: 28, s: 0.18, o: 0.45 },
    { c: 'rgba(255,65,130,0.82)', y: 0.50, r: 24, s: -0.22, o: 0.78 },
    { c: 'rgba(255,220,120,0.75)', y: 0.62, r: 16, s: 0.32, o: 0.62 },
  ];
  for (const orb of orbs) {
    const x = (((orb.o + t * orb.s) % 1) + 1) % 1 * w;
    const rg = fallbackCtx.createRadialGradient(x, orb.y * h, 1, x, orb.y * h, orb.r * 2.2);
    rg.addColorStop(0, orb.c);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    fallbackCtx.fillStyle = rg;
    fallbackCtx.beginPath();
    fallbackCtx.arc(x, orb.y * h, orb.r * 2.2, 0, Math.PI * 2);
    fallbackCtx.fill();
  }

  // Dark silhouette
  const cx = w * (0.48 + 0.05 * Math.sin(t * Math.PI * 2));
  fallbackCtx.fillStyle = '#12141c';
  fallbackCtx.beginPath();
  fallbackCtx.ellipse(cx, h * 0.47, 54, 68, 0, 0, Math.PI * 2);
  fallbackCtx.fill();
  fallbackCtx.beginPath();
  fallbackCtx.ellipse(cx, h * 0.85, 118, 95, 0, 0, Math.PI * 2);
  fallbackCtx.fill();
}

function updateSplitAndOrbUI() {
  const showSplit = state.viewMode === 'split';
  splitLineEl.classList.toggle('hidden', !showSplit);
  splitLineEl.style.left = `${(state.splitX * 100).toFixed(2)}%`;
  tagBeforeEl.classList.toggle('hidden', state.viewMode === 'after');
  tagAfterEl.classList.toggle('hidden', state.viewMode === 'before');

  const showOrb = state.spotlight > 0.02 && state.viewMode !== 'before';
  spotOrbEl.classList.toggle('hidden', !showOrb);
  spotOrbEl.style.left = `${(state.spotX * 100).toFixed(1)}%`;
  spotOrbEl.style.top = `${(state.spotY * 100).toFixed(1)}%`;
}

function updateTrimUI() {
  const dur = Math.max(0.25, duration);
  const leftPct = (trimStart / dur) * 100;
  const rightPct = 100 - (trimEnd / dur) * 100;
  trimRangeEl.style.left = `${leftPct.toFixed(2)}%`;
  trimRangeEl.style.right = `${rightPct.toFixed(2)}%`;
  trimSummaryEl.textContent = `${trimStart.toFixed(1)}s → ${trimEnd.toFixed(1)}s (${(trimEnd - trimStart).toFixed(1)}s)`;
}

function resetTrim(dur) {
  duration = Math.max(0.5, Number.isFinite(dur) ? dur : 4.0);
  trimStart = 0;
  trimEnd = duration;
  trimInSlider.max = duration.toFixed(2);
  trimOutSlider.max = duration.toFixed(2);
  trimInSlider.value = '0';
  trimOutSlider.value = duration.toFixed(2);
  updateTrimUI();
}

function setPlayButtonLabel(playing) {
  btnPlay.innerHTML = playing ? '&#10074;&#10074; Pause' : '&#9654; Play';
}

function loadVideoSource(url, label, suggestedLut = null) {
  useFallbackCanvas = false;
  if (suggestedLut) {
    state.lut = suggestedLut;
    syncLutChips();
  }
  sourceBadgeEl.textContent = label;
  videoEl.src = url;
  videoEl.load();
  videoEl.onloadedmetadata = () => {
    resetTrim(videoEl.duration || 4.0);
    syncCanvasResolution();
    videoEl.currentTime = 0;
    videoEl.playbackRate = state.speed;
    videoEl.play().then(() => setPlayButtonLabel(true)).catch(() => setPlayButtonLabel(false));
  };
  videoEl.onerror = () => {
    useFallbackCanvas = true;
    resetTrim(4.0);
    syncCanvasResolution();
    fallbackPlaying = true;
    setPlayButtonLabel(true);
    sourceBadgeEl.textContent = `${label} (Live Stream)`;
  };
}

function syncLutChips() {
  document.querySelectorAll('#lut-grid .preset-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lut === state.lut);
  });
}

function syncAspectChips() {
  document.querySelectorAll('#aspect-grid .preset-chip').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.aspect === state.aspect);
  });
}

function syncSliders() {
  const map = [
    ['sl-shadow', 'out-shadow', state.shadowLift, (v) => `${Math.round(v * 100)}%`],
    ['sl-exposure', 'out-exposure', state.exposure, (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`],
    ['sl-contrast', 'out-contrast', state.contrast, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
    ['sl-saturation', 'out-saturation', state.saturation, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
    ['sl-warmth', 'out-warmth', state.warmth, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
    ['sl-clarity', 'out-clarity', state.clarity, (v) => `${Math.round(v * 100)}%`],
    ['sl-halation', 'out-halation', state.halation, (v) => `${Math.round(v * 100)}%`],
    ['sl-spotlight', 'out-spotlight', state.spotlight, (v) => `${Math.round(v * 100)}%`],
    ['sl-grain', 'out-grain', state.grain, (v) => `${Math.round(v * 100)}%`],
    ['sl-voice-clean', 'out-voice-clean', state.voiceClean, (v) => `${Math.round(v * 100)}%`],
    ['sl-voice-boost', 'out-voice-boost', state.voiceBoost, (v) => `${Math.round(v * 100)}%`],
  ];
  for (const [slId, outId, val, fmt] of map) {
    document.getElementById(slId).value = String(val);
    document.getElementById(outId).textContent = fmt(val);
  }
  document.getElementById('chk-studio-audio').checked = state.studioAudio;
}

function bindSlider(slId, outId, key, fmt) {
  const sl = document.getElementById(slId);
  const out = document.getElementById(outId);
  sl.addEventListener('input', () => {
    const val = Number(sl.value);
    state[key] = val;
    out.textContent = fmt(val);
    audioEngine.applyParams(state);
    updateSplitAndOrbUI();
  });
}

function renderSampleStrip() {
  sampleStripEl.innerHTML = '';
  for (const s of samples) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sample-chip ${s.id === activeSampleId ? 'active' : ''}`;
    btn.innerHTML = `<strong>${s.title}</strong><span>${s.subtitle}</span>`;
    btn.addEventListener('click', () => {
      activeSampleId = s.id;
      renderSampleStrip();
      loadVideoSource(s.url, `${s.title} • ${s.duration_sec}s`, s.suggested_lut);
    });
    sampleStripEl.appendChild(btn);
  }
}

async function initSamples() {
  let list = [];
  try {
    const res = await fetch('../api/video/samples');
    if (res.ok) list = (await res.json()).samples || [];
  } catch {
    // static fallback
  }
  if (!list.length) {
    try {
      const res = await fetch('./samples/manifest.json');
      if (res.ok) list = (await res.json()).samples || [];
    } catch {
      // procedural fallback
    }
  }
  samples = list;
  if (samples.length) {
    activeSampleId = samples[0].id;
    renderSampleStrip();
    loadVideoSource(samples[0].url, `${samples[0].title} • ${samples[0].duration_sec}s`, samples[0].suggested_lut);
  } else {
    useFallbackCanvas = true;
    resetTrim(4.0);
    syncCanvasResolution();
    sourceBadgeEl.textContent = 'Procedural Neon Demo • 4.0s';
  }
}

// Wire sliders
bindSlider('sl-shadow', 'out-shadow', 'shadowLift', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-exposure', 'out-exposure', 'exposure', (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`);
bindSlider('sl-contrast', 'out-contrast', 'contrast', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`);
bindSlider('sl-saturation', 'out-saturation', 'saturation', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`);
bindSlider('sl-warmth', 'out-warmth', 'warmth', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`);
bindSlider('sl-clarity', 'out-clarity', 'clarity', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-halation', 'out-halation', 'halation', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-spotlight', 'out-spotlight', 'spotlight', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-grain', 'out-grain', 'grain', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-voice-clean', 'out-voice-clean', 'voiceClean', (v) => `${Math.round(v * 100)}%`);
bindSlider('sl-voice-boost', 'out-voice-boost', 'voiceBoost', (v) => `${Math.round(v * 100)}%`);

document.getElementById('chk-studio-audio').addEventListener('change', (e) => {
  state.studioAudio = Boolean(e.target.checked);
  audioEngine.ensureReady();
  audioEngine.applyParams(state);
});

document.getElementById('btn-reset').addEventListener('click', () => {
  Object.assign(state, DEFAULT_STATE);
  syncSliders();
  syncLutChips();
  syncAspectChips();
  syncCanvasResolution();
  updateSplitAndOrbUI();
  showToast('Reset to balanced cinema defaults.');
});

// Tabs
document.querySelectorAll('#dock-tabs .dock-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('#dock-tabs .dock-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    const id = tab.dataset.tab;
    document.getElementById('tab-clean').classList.toggle('hidden', id !== 'clean');
    document.getElementById('tab-cinema').classList.toggle('hidden', id !== 'cinema');
    document.getElementById('tab-audio').classList.toggle('hidden', id !== 'audio');
  });
});

// View Mode Toggle
document.querySelectorAll('#view-mode-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#view-mode-group .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.viewMode = btn.dataset.mode;
    updateSplitAndOrbUI();
  });
});

// LUT & Aspect chips
document.querySelectorAll('#lut-grid .preset-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.lut = btn.dataset.lut;
    syncLutChips();
  });
});

document.querySelectorAll('#aspect-grid .preset-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.aspect = btn.dataset.aspect;
    syncAspectChips();
    syncCanvasResolution();
  });
});

// Transport
btnPlay.addEventListener('click', () => {
  if (useFallbackCanvas) {
    fallbackPlaying = !fallbackPlaying;
    setPlayButtonLabel(fallbackPlaying);
    return;
  }
  audioEngine.ensureReady();
  audioEngine.applyParams(state);
  if (videoEl.paused) {
    if (videoEl.currentTime >= trimEnd - 0.05 || videoEl.currentTime < trimStart) {
      videoEl.currentTime = trimStart;
    }
    videoEl.play().then(() => setPlayButtonLabel(true)).catch(() => {});
  } else {
    videoEl.pause();
    setPlayButtonLabel(false);
  }
});

btnLoop.addEventListener('click', () => {
  state.loop = !state.loop;
  btnLoop.classList.toggle('active', state.loop);
});

btnMute.addEventListener('click', () => {
  videoEl.muted = !videoEl.muted;
  btnMute.textContent = videoEl.muted ? 'Muted' : 'Audio On';
  btnMute.classList.toggle('active', !videoEl.muted);
});

speedSelect.addEventListener('change', () => {
  state.speed = Number(speedSelect.value) || 1.0;
  videoEl.playbackRate = state.speed;
});

trimInSlider.addEventListener('input', () => {
  trimStart = Math.min(Number(trimInSlider.value), trimEnd - 0.25);
  trimInSlider.value = trimStart.toFixed(2);
  if (!useFallbackCanvas && videoEl.currentTime < trimStart) videoEl.currentTime = trimStart;
  updateTrimUI();
});

trimOutSlider.addEventListener('input', () => {
  trimEnd = Math.max(Number(trimOutSlider.value), trimStart + 0.25);
  trimOutSlider.value = trimEnd.toFixed(2);
  if (!useFallbackCanvas && videoEl.currentTime > trimEnd) videoEl.currentTime = trimStart;
  updateTrimUI();
});

trimTrackEl.addEventListener('click', (e) => {
  const rect = trimTrackEl.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const target = frac * duration;
  if (useFallbackCanvas) fallbackTime = target;
  else videoEl.currentTime = target;
});

// Upload & Drag/Drop
const fileInput = document.getElementById('file-input');
document.getElementById('btn-upload').addEventListener('click', () => fileInput.click());

function handleVideoFile(file) {
  if (!file || !file.type.startsWith('video/')) {
    showToast('Please select an MP4, WebM, or MOV video file.', 'error');
    return;
  }
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = URL.createObjectURL(file);
  activeSampleId = null;
  renderSampleStrip();
  loadVideoSource(currentObjectUrl, `${file.name} (${(file.size / 1048576).toFixed(1)} MB)`);
  showToast(`Loaded ${file.name}`);
}

fileInput.addEventListener('change', (e) => {
  handleVideoFile(e.target.files?.[0]);
  e.target.value = '';
});

viewportEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  viewportEl.classList.add('drag-over');
});
viewportEl.addEventListener('dragleave', () => viewportEl.classList.remove('drag-over'));
viewportEl.addEventListener('drop', (e) => {
  e.preventDefault();
  viewportEl.classList.remove('drag-over');
  handleVideoFile(e.dataTransfer?.files?.[0]);
});

// Interactive Split Curtain & Spotlight Orb drag
let dragTarget = null;
splitLineEl.addEventListener('pointerdown', (e) => {
  dragTarget = 'split';
  splitLineEl.setPointerCapture(e.pointerId);
});
spotOrbEl.addEventListener('pointerdown', (e) => {
  dragTarget = 'orb';
  spotOrbEl.setPointerCapture(e.pointerId);
});
window.addEventListener('pointermove', (e) => {
  if (!dragTarget) return;
  const rect = viewportEl.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
  if (dragTarget === 'split') {
    state.splitX = Math.min(0.95, Math.max(0.05, x));
  } else if (dragTarget === 'orb') {
    state.spotX = x;
    state.spotY = y;
  }
  updateSplitAndOrbUI();
});
window.addEventListener('pointerup', () => { dragTarget = null; });

// Exports
async function runExport(isVip) {
  if (isVip) {
    const auth = await checkout.authorizeVipExport();
    if (!auth.ok) {
      checkout.openCheckout(() => runExport(true));
      return;
    }
  }

  exportAbort = new AbortController();
  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = isVip ? 'Mastering 4K Cinema Video (60fps)…' : 'Exporting Clean HD Video ($0)…';
  exportProgressFillEl.style.width = '2%';

  try {
    const res = await exportGradedVideo({
      videoEl,
      fallbackCanvas,
      useFallbackCanvas,
      audioEngine,
      params: state,
      trimStart,
      trimEnd,
      speed: state.speed,
      isVip,
      signal: exportAbort.signal,
      onProgress: (p, text) => {
        exportProgressFillEl.style.width = `${Math.round(p * 100)}%`;
        exportProgressTextEl.textContent = text;
      },
    });
    if (!exportAbort.signal.aborted) {
      showToast(`Saved ${res.filename} (${res.width}×${res.height})!`, isVip ? 'vip' : 'info');
    }
  } catch (err) {
    showToast(`Export failed: ${err.message}`, 'error');
  } finally {
    exportOverlayEl.classList.add('hidden');
    exportAbort = null;
  }
}

document.getElementById('btn-export-free').addEventListener('click', () => runExport(false));
document.getElementById('btn-export-vip').addEventListener('click', () => runExport(true));
btnCancelExport.addEventListener('click', () => {
  if (exportAbort) exportAbort.abort();
});

// 60fps Main Render Loop
function tick(now) {
  const dt = Math.min(0.05, (now - lastFrameTs) / 1000);
  lastFrameTs = now;

  let curT = 0;
  if (useFallbackCanvas) {
    if (fallbackPlaying) {
      fallbackTime += dt * state.speed;
      if (fallbackTime >= trimEnd) {
        fallbackTime = state.loop ? trimStart : trimEnd;
        if (!state.loop) {
          fallbackPlaying = false;
          setPlayButtonLabel(false);
        }
      }
    }
    curT = fallbackTime;
    drawProceduralFallback(curT / Math.max(0.5, duration));
    shader.render(fallbackCanvas, state, fallbackCanvas.width, fallbackCanvas.height);
  } else {
    if (!videoEl.paused && videoEl.currentTime >= trimEnd - 0.02) {
      if (state.loop) {
        videoEl.currentTime = trimStart;
      } else {
        videoEl.pause();
        setPlayButtonLabel(false);
      }
    }
    curT = videoEl.currentTime || 0;
    if (videoEl.readyState >= 2) {
      shader.render(videoEl, state, videoEl.videoWidth || 640, videoEl.videoHeight || 360);
    }
  }

  timecodeEl.textContent = `${fmtTime(curT)} / ${fmtTime(duration)}`;
  trimPlayheadEl.style.left = `${((curT / Math.max(0.25, duration)) * 100).toFixed(2)}%`;

  requestAnimationFrame(tick);
}

// Boot
syncSliders();
syncLutChips();
syncAspectChips();
updateSplitAndOrbUI();
checkout.verifyStoredPass();
initSamples();
requestAnimationFrame(tick);
