/**
 * CineGrade Pro — Unified CapCut + Meitu Non-Destructive Multi-Track Studio Controller
 */

import {
  DEFAULT_COLOR,
  DEFAULT_RETOUCH,
  DEFAULT_TRANSFORM,
  createAudioClip,
  createEffectClip,
  createTextClip,
  createVideoClip,
  uid,
} from './timeline/project-schema.js';
import { ProjectStore } from './timeline/project-store.js';
import { TimelineUI } from './timeline/timeline-ui.js';
import { AudioMixer, BUILTIN_BGM_TRACKS } from './audio/audio-mixer.js';
import { LandmarkTracker } from './ai/landmark-tracker.js';
import { MaskTool } from './ai/mask-tool.js';
import { VideoCompositor } from './render/compositor.js';
import { exportFrameSnapshot, exportMultiTrackTimeline } from './export/export-pipeline.js';
import { VideoCheckoutManager } from './checkout.js';
import {
  VIRAL_PRESETS,
  SOCIAL_TEMPLATES,
  SOCIAL_FRAMES,
  computeExactDimensions,
} from '../../shared/presets.js?v=1';
import { initI18n } from '../../shared/i18n.js?v=1';

const store = new ProjectStore();
const audioMixer = new AudioMixer();
const landmarkTracker = new LandmarkTracker();

// Video element pool (assetId+slot -> HTMLVideoElement)
const videoPool = new Map();
let samples = [];
let isPlaying = false;
let lastWallTs = performance.now();
let viewMode = 'after'; // 'after' | 'split' | 'before'
let holdBefore = false;
let splitX = 0.5;
let exportAbort = null;
let toastTimer = null;

// Core DOM refs
const canvasEl = document.getElementById('video-canvas');
const maskCanvasEl = document.getElementById('mask-canvas');
const viewportEl = document.getElementById('viewport');
const sourceBadgeEl = document.getElementById('source-badge');
const aiBadgeEl = document.getElementById('ai-tracking-badge');
const sampleStripEl = document.getElementById('sample-strip');
const splitLineEl = document.getElementById('split-line');
const spotOrbEl = document.getElementById('spot-orb');
const tagBeforeEl = document.getElementById('tag-before');
const tagAfterEl = document.getElementById('tag-after');

const btnPlay = document.getElementById('btn-play');
const btnLoop = document.getElementById('btn-loop');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const timecodeEl = document.getElementById('timecode-display');

const exportOverlayEl = document.getElementById('export-overlay');
const exportOverlayTitleEl = document.getElementById('export-overlay-title');
const exportProgressFillEl = document.getElementById('export-progress-fill');
const exportProgressTextEl = document.getElementById('export-progress-text');
const toastEl = document.getElementById('toast-el');

const compositor = new VideoCompositor(canvasEl);

function showToast(msg, kind = 'info') {
  toastEl.textContent = msg;
  toastEl.className = `toast ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3400);
}

const maskTool = new MaskTool({
  maskCanvas: maskCanvasEl,
  previewCanvas: canvasEl,
  onStatus: showToast,
});

const timelineUI = new TimelineUI({
  store,
  audioMixer,
  rulerEl: document.getElementById('tl-ruler'),
  tracksEl: document.getElementById('tl-tracks'),
  scrollEl: document.getElementById('tl-scroll'),
  playheadEl: document.getElementById('tl-playhead'),
  onSeek: (t) => seekTo(t),
});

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
  const ss = (s % 60).toFixed(2).padStart(5, '0');
  return `${mm}:${ss}`;
}

function getOrCreateVideo(assetId, slot = 'main') {
  const asset = store.getAsset(assetId);
  if (!asset || !asset.url) return null;
  const key = `${slot}:${assetId}`;
  let entry = videoPool.get(key);
  if (entry && entry.url === asset.url) return entry.el;

  const vid = document.createElement('video');
  vid.crossOrigin = 'anonymous';
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.src = asset.url;
  vid.load();
  vid.addEventListener('loadedmetadata', () => {
    if (!asset.width && vid.videoWidth) {
      asset.width = vid.videoWidth;
      asset.height = vid.videoHeight;
      asset.duration = Number((vid.duration || asset.duration || 4.0).toFixed(3));
      syncCanvasResolution();
    }
  });
  entry = { el: vid, url: asset.url };
  videoPool.set(key, entry);
  if (slot === 'main') {
    audioMixer.attachVideoElement(vid);
  }
  return vid;
}

function getSelectedVideoClip() {
  const found = store.getSelectedClip();
  if (found && found.clip.kind === 'video') return found.clip;
  const mainTrack = store.getTrack('video_main');
  return mainTrack?.clips[0] || null;
}

function syncCanvasResolution() {
  const firstClip = getSelectedVideoClip() || store.getTrack('video_main')?.clips[0];
  const asset = firstClip ? store.getAsset(firstClip.assetId) : null;
  const srcW = asset?.width || 640;
  const srcH = asset?.height || 360;
  const dims = computeExactDimensions({
    srcW,
    srcH,
    templateId: store.project.canvas.aspect || 'original',
    defaultLongEdge: 960,
    maxLongEdge: 1280,
  });
  if (canvasEl.width !== dims.width || canvasEl.height !== dims.height) {
    canvasEl.width = dims.width;
    canvasEl.height = dims.height;
    maskTool.syncSize();
  }
  updateMpReadout();
}

function updateMpReadout() {
  const el = document.getElementById('mp-live-readout');
  if (!el) return;
  const res = document.getElementById('select-export-res').value;
  const longEdge = res === '4k' ? 3840 : res === '720p' ? 1280 : 1920;
  const firstClip = store.getTrack('video_main')?.clips[0];
  const asset = firstClip ? store.getAsset(firstClip.assetId) : null;
  const dims = computeExactDimensions({
    srcW: asset?.width || 1280,
    srcH: asset?.height || 720,
    templateId: store.project.canvas.aspect || 'original',
    defaultLongEdge: longEdge,
    maxLongEdge: 3840,
  });
  el.textContent = `${dims.width}×${dims.height} • ${dims.megapixels} MP`;
}

function seekTo(sec) {
  store.setPlayhead(sec);
  const t = store.project.ui.playhead;
  const active = store.getActiveClipsAt(t);
  if (active.mainClip) {
    const vid = getOrCreateVideo(active.mainClip.assetId, 'main');
    if (vid) {
      const targetSrc = Math.max(0, active.mainClip.sourceIn + (t - active.mainClip.startTime) * (active.mainClip.speed || 1));
      try { vid.currentTime = targetSrc; } catch { /* ignore */ }
    }
  }
  if (isPlaying) audioMixer.schedulePlayback(store.project, t);
  timelineUI.updatePlayhead(t);
}

function pauseAllVideos() {
  for (const { el } of videoPool.values()) {
    try { el.pause(); } catch { /* ignore */ }
  }
}

function togglePlay() {
  audioMixer.ensureReady();
  audioMixer.applyMasterParams(store.project.audioMaster);
  isPlaying = !isPlaying;
  btnPlay.innerHTML = isPlaying ? '&#10074;&#10074; Pause' : '&#9654; Play';
  if (isPlaying) {
    if (store.project.ui.playhead >= store.getTotalDuration() - 0.05) {
      store.setPlayhead(0);
    }
    audioMixer.schedulePlayback(store.project, store.project.ui.playhead);
  } else {
    pauseAllVideos();
    audioMixer.stopAllScheduled();
  }
}

function updateCompareUI() {
  const effective = holdBefore ? 'before' : viewMode;
  splitLineEl.classList.toggle('hidden', effective !== 'split');
  splitLineEl.style.left = `${(splitX * 100).toFixed(2)}%`;
  tagBeforeEl.classList.toggle('hidden', effective !== 'split');
  tagAfterEl.classList.toggle('hidden', effective !== 'split');
  const clip = getSelectedVideoClip();
  const showOrb = clip && (clip.color?.spotlight || 0) > 0.02 && effective !== 'before' && !maskTool.enabled;
  spotOrbEl.classList.toggle('hidden', !showOrb);
  if (showOrb) {
    spotOrbEl.style.left = `${((clip.color?.spotX ?? 0.5) * 100).toFixed(1)}%`;
    spotOrbEl.style.top = `${((clip.color?.spotY ?? 0.44) * 100).toFixed(1)}%`;
  }
}

function syncInspectorUI() {
  btnUndo.disabled = !store.canUndo;
  btnRedo.disabled = !store.canRedo;
  document.getElementById('chk-ripple').checked = Boolean(store.project.ui.rippleDelete);
  document.getElementById('out-tl-zoom').textContent = `${store.project.ui.zoomPxPerSec}px`;
  document.getElementById('sl-tl-zoom').value = String(store.project.ui.zoomPxPerSec);

  const found = store.getSelectedClip();
  const titleEl = document.getElementById('selected-clip-title');
  const kindEl = document.getElementById('selected-clip-kind');
  const vidControls = document.getElementById('clip-video-controls');
  const txtControls = document.getElementById('clip-text-controls');

  if (!found) {
    titleEl.textContent = 'No Clip Selected';
    kindEl.textContent = '—';
    return;
  }
  const { clip, track } = found;
  titleEl.textContent = clip.name;
  kindEl.textContent = track.label.split(' ')[0];

  const isText = clip.kind === 'text';
  vidControls.classList.toggle('hidden', isText);
  txtControls.classList.toggle('hidden', !isText);

  if (isText) {
    const s = clip.style || {};
    document.getElementById('input-text-content').value = s.content || '';
    document.getElementById('sl-text-size').value = String(s.fontSize || 46);
    document.getElementById('out-text-size').textContent = `${s.fontSize || 46}px`;
    document.getElementById('sl-text-y').value = String(s.yOffset || 0);
    document.getElementById('out-text-y').textContent = `${Math.round((s.yOffset || 0) * 100)}%`;
    document.getElementById('input-text-color').value = s.color || '#ffffff';
    document.getElementById('chk-text-behind').checked = Boolean(s.behindSubject);
    document.getElementById('chk-text-bg').checked = Boolean(s.showBg);
  }

  if (clip.kind === 'video') {
    const tf = clip.transform || DEFAULT_TRANSFORM;
    document.getElementById('sl-clip-speed').value = String(clip.speed || 1);
    document.getElementById('out-clip-speed').textContent = `${Number(clip.speed || 1).toFixed(2)}×`;
    document.getElementById('sl-clip-opacity').value = String(clip.opacity ?? 1);
    document.getElementById('out-clip-opacity').textContent = `${Math.round((clip.opacity ?? 1) * 100)}%`;
    document.getElementById('sl-clip-scale').value = String(tf.scale ?? 1);
    document.getElementById('out-clip-scale').textContent = `${Math.round((tf.scale ?? 1) * 100)}%`;
    document.getElementById('sl-clip-rot').value = String(tf.rotation ?? 0);
    document.getElementById('out-clip-rot').textContent = `${Math.round(tf.rotation ?? 0)}°`;
    document.getElementById('sl-clip-posx').value = String(tf.posX ?? 0);
    document.getElementById('out-clip-posx').textContent = `${Math.round((tf.posX ?? 0) * 100)}%`;
    document.getElementById('sl-clip-posy').value = String(tf.posY ?? 0);
    document.getElementById('out-clip-posy').textContent = `${Math.round((tf.posY ?? 0) * 100)}%`;
    document.getElementById('sl-clip-crop').value = String(tf.cropL ?? 0);
    document.getElementById('out-clip-crop').textContent = `${Math.round((tf.cropL ?? 0) * 100)}%`;
    document.getElementById('select-transition').value = clip.transitionIn || 'none';
    document.getElementById('chk-live-cutout').checked = Boolean(clip.cutout?.enabled);
    document.getElementById('select-cutout-bg').value = clip.cutout?.mode || 'blur';
    document.getElementById('input-cutout-color').value = clip.cutout?.bgColor || '#0e0b16';

    // Color sliders
    const c = clip.color || DEFAULT_COLOR;
    const colorMap = [
      ['sl-shadow', 'out-shadow', c.shadowLift ?? 0.45, (v) => `${Math.round(v * 100)}%`],
      ['sl-exposure', 'out-exposure', c.exposure ?? 0.08, (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`],
      ['sl-contrast', 'out-contrast', c.contrast ?? 0.14, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
      ['sl-saturation', 'out-saturation', c.saturation ?? 0.10, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
      ['sl-warmth', 'out-warmth', c.warmth ?? 0.04, (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
      ['sl-clarity', 'out-clarity', c.clarity ?? 0.22, (v) => `${Math.round(v * 100)}%`],
      ['sl-ocr-crisp', 'out-ocr-crisp', c.ocrCrisp ?? 0.10, (v) => `${Math.round(v * 100)}%`],
      ['sl-halation', 'out-halation', c.halation ?? 0.20, (v) => `${Math.round(v * 100)}%`],
      ['sl-spotlight', 'out-spotlight', c.spotlight ?? 0.15, (v) => `${Math.round(v * 100)}%`],
      ['sl-grain', 'out-grain', c.grain ?? 0.06, (v) => `${Math.round(v * 100)}%`],
    ];
    for (const [id, oid, val, fmt] of colorMap) {
      document.getElementById(id).value = String(val);
      document.getElementById(oid).textContent = fmt(Number(val));
    }
    document.querySelectorAll('#lut-grid .preset-chip').forEach((b) => b.classList.toggle('active', b.dataset.lut === (c.lut || 'none')));

    // Retouch sliders
    const r = clip.retouch || DEFAULT_RETOUCH;
    const retMap = [
      ['sl-retouch-smooth', 'out-retouch-smooth', r.skinSmooth],
      ['sl-retouch-bright', 'out-retouch-bright', r.skinBrighten],
      ['sl-retouch-blemish', 'out-retouch-blemish', r.blemishClean],
      ['sl-retouch-blush', 'out-retouch-blush', r.rosyBlush],
      ['sl-retouch-lip', 'out-retouch-lip', r.lipTint],
      ['sl-retouch-teeth', 'out-retouch-teeth', r.teethWhiten],
      ['sl-retouch-slim', 'out-retouch-slim', r.slimFace],
      ['sl-retouch-vline', 'out-retouch-vline', r.vLineChin],
      ['sl-retouch-eyes', 'out-retouch-eyes', r.enlargeEyes],
      ['sl-retouch-nose', 'out-retouch-nose', r.slimNose],
      ['sl-retouch-legs', 'out-retouch-legs', r.longLegs],
      ['sl-retouch-waist', 'out-retouch-waist', r.slimWaist],
      ['sl-retouch-shoulders', 'out-retouch-shoulders', r.narrowShoulders],
    ];
    for (const [id, oid, val] of retMap) {
      const n = Number(val || 0);
      document.getElementById(id).value = String(n);
      document.getElementById(oid).textContent = `${Math.round(n * 100)}%`;
    }
  }

  if (clip.kind === 'audio') {
    document.getElementById('sl-aud-vol').value = String(clip.volume ?? 1);
    document.getElementById('out-aud-vol').textContent = `${Math.round((clip.volume ?? 1) * 100)}%`;
    document.getElementById('sl-aud-fadein').value = String(clip.fadeIn ?? 0.25);
    document.getElementById('out-aud-fadein').textContent = `${Number(clip.fadeIn ?? 0.25).toFixed(2)}s`;
    document.getElementById('sl-aud-fadeout').value = String(clip.fadeOut ?? 0.5);
    document.getElementById('out-aud-fadeout').textContent = `${Number(clip.fadeOut ?? 0.5).toFixed(2)}s`;
  }

  updateCompareUI();
}

store.subscribe((_, reason) => {
  if (reason !== 'playhead') {
    timelineUI.render();
    syncInspectorUI();
  } else {
    timelineUI.updatePlayhead(store.project.ui.playhead);
  }
});

// --- UI Initialization ---
function switchTab(tabId) {
  document.querySelectorAll('#dock-tabs .dock-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabId));
  for (const id of ['clip', 'beauty', 'color', 'ai', 'audio', 'export']) {
    document.getElementById(`tab-${id}`).classList.toggle('hidden', id !== tabId);
  }
}

document.querySelectorAll('#dock-tabs .dock-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

function initPresetsAndExportUI() {
  const presetGrid = document.getElementById('viral-preset-grid');
  presetGrid.innerHTML = '';
  for (const p of VIRAL_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'viral-chip';
    btn.innerHTML = `<span class="viral-swatch" style="background:${p.swatch}"></span><span class="viral-chip-meta"><strong>${p.name}</strong><span>${p.tag}</span></span>`;
    btn.addEventListener('click', () => {
      const clip = getSelectedVideoClip();
      if (!clip) return;
      store.updateClip(clip.id, (c) => { Object.assign(c.color, p.video); }, true);
      showToast(`Applied "${p.name}" to ${clip.name}`, 'vip');
    });
    presetGrid.appendChild(btn);
  }

  const aspectGrid = document.getElementById('aspect-grid');
  aspectGrid.innerHTML = '';
  for (const tpl of SOCIAL_TEMPLATES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-chip ${tpl.id === store.project.canvas.aspect ? 'active' : ''}`;
    btn.dataset.aspect = tpl.id;
    btn.innerHTML = `<span>${tpl.short}</span><span class="mono" style="font-size:9px;color:var(--text-secondary)">${tpl.platform}</span>`;
    btn.addEventListener('click', () => {
      store.setCanvasConfig({ aspect: tpl.id });
      aspectGrid.querySelectorAll('.preset-chip').forEach((b) => b.classList.toggle('active', b.dataset.aspect === tpl.id));
      syncCanvasResolution();
    });
    aspectGrid.appendChild(btn);
  }

  const frameSel = document.getElementById('select-frame-style');
  frameSel.innerHTML = SOCIAL_FRAMES.map((f) => `<option value="${f.id}">${f.name}</option>`).join('');
  frameSel.addEventListener('change', () => store.setCanvasConfig({ frameStyle: frameSel.value }));

  document.getElementById('select-export-res').addEventListener('change', updateMpReadout);
  document.getElementById('select-export-fps').addEventListener('change', (e) => store.setCanvasConfig({ fps: Number(e.target.value) || 30 }));
  document.getElementById('select-export-bitrate').addEventListener('change', (e) => store.setCanvasConfig({ bitrateMbps: Number(e.target.value) || 10 }));
  document.getElementById('select-video-format').addEventListener('change', (e) => store.setCanvasConfig({ format: e.target.value }));

  // Built-in procedural studio BGM tracks (real decoded AudioBuffers + waveforms!)
  const bgmList = document.getElementById('bgm-library-list');
  bgmList.innerHTML = '';
  for (const t of BUILTIN_BGM_TRACKS) {
    const row = document.createElement('div');
    row.className = 'bgm-row';
    row.innerHTML = `<div><strong>${t.name}</strong><small>${t.bpm} BPM &bull; ${t.duration}s Stereo WAV</small></div><button class="btn-mini" type="button">+ Add</button>`;
    row.querySelector('button').addEventListener('click', async () => {
      try {
        const asset = await audioMixer.synthesizeBuiltinBgm(t.id);
        store.addAsset(asset);
        const start = store.getTrackEnd('audio_main');
        store.addClip('audio_main', createAudioClip({
          assetId: asset.id,
          name: asset.name,
          startTime: start,
          sourceIn: 0,
          sourceOut: asset.duration,
          colorTag: asset.colorTag,
        }));
        showToast(`Added "${asset.name}" with live waveform!`, 'vip');
      } catch (err) {
        showToast(`Audio synth error: ${err.message}`, 'error');
      }
    });
    bgmList.appendChild(row);
  }
}

function appendSampleToTimeline(sample, isOverlay = false) {
  const assetId = `sample_${sample.id}`;
  if (!store.getAsset(assetId)) {
    store.addAsset({
      id: assetId,
      name: sample.title,
      url: sample.url,
      sampleUrl: sample.url,
      duration: sample.duration_sec || 4.0,
      width: 640,
      height: 360,
      kind: 'video',
    });
  }
  const trackId = isOverlay ? 'video_overlay' : 'video_main';
  const start = isOverlay ? store.project.ui.playhead : store.getTrackEnd(trackId);
  const clip = createVideoClip({
    assetId,
    name: sample.title,
    startTime: start,
    sourceIn: 0,
    sourceOut: sample.duration_sec || 4.0,
    isOverlay,
    sampleUrl: sample.url,
  });
  if (sample.suggested_lut) clip.color.lut = sample.suggested_lut;
  store.addClip(trackId, clip);
  getOrCreateVideo(assetId, isOverlay ? clip.id : 'main');
  sourceBadgeEl.textContent = `${sample.title} • ${store.getTrack('video_main')?.clips.length || 0} clips`;
}

function renderSampleStrip() {
  sampleStripEl.innerHTML = '';
  for (const s of samples) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sample-chip';
    btn.innerHTML = `<strong>${s.title}</strong><span>${s.duration_sec}s &bull; +Add</span>`;
    btn.addEventListener('click', () => {
      appendSampleToTimeline(s, false);
      showToast(`Appended "${s.title}" to V1 Main!`);
    });
    sampleStripEl.appendChild(btn);
  }
}

async function initSamples() {
  let list = [];
  try {
    const res = await fetch('../api/video/samples');
    if (res.ok) list = (await res.json()).samples || [];
  } catch { /* static fallback */ }
  if (!list.length) {
    try {
      const res = await fetch('./samples/manifest.json');
      if (res.ok) list = (await res.json()).samples || [];
    } catch { /* ignore */ }
  }
  samples = list;
  renderSampleStrip();
  if (samples.length) {
    appendSampleToTimeline(samples[0], false);
    if (samples.length > 1) {
      const second = samples[1];
      appendSampleToTimeline(second, false);
      const v1 = store.getTrack('video_main').clips;
      if (v1[1]) store.updateClip(v1[1].id, (c) => { c.transitionIn = 'crossfade'; });
      store.selectClip(v1[0].id);
    }
  }
  syncCanvasResolution();
  timelineUI.render();
  syncInspectorUI();
}

// --- Bindings: Clip, Color, Retouch, Text, Audio, Timeline ---
function bindClipRange(id, outId, setter, fmt) {
  document.getElementById(id).addEventListener('input', (e) => {
    const clip = getSelectedVideoClip();
    if (!clip) return;
    const val = Number(e.target.value);
    document.getElementById(outId).textContent = fmt(val);
    store.updateClip(clip.id, (c) => setter(c, val), false);
  });
}

bindClipRange('sl-clip-speed', 'out-clip-speed', (c, v) => {
  c.speed = v;
  c.duration = Number(Math.max(0.2, (c.sourceOut - c.sourceIn) / Math.max(0.25, v)).toFixed(3));
}, (v) => `${v.toFixed(2)}×`);
bindClipRange('sl-clip-opacity', 'out-clip-opacity', (c, v) => { c.opacity = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-scale', 'out-clip-scale', (c, v) => { c.transform.scale = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-rot', 'out-clip-rot', (c, v) => { c.transform.rotation = v; }, (v) => `${Math.round(v)}°`);
bindClipRange('sl-clip-posx', 'out-clip-posx', (c, v) => { c.transform.posX = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-posy', 'out-clip-posy', (c, v) => { c.transform.posY = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-crop', 'out-clip-crop', (c, v) => {
  c.transform.cropL = v; c.transform.cropR = v; c.transform.cropT = v; c.transform.cropB = v;
}, (v) => `${Math.round(v * 100)}%`);

document.getElementById('btn-flip-h').addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (c) store.updateClip(c.id, (cl) => { cl.transform.flipH = !cl.transform.flipH; }, true);
});
document.getElementById('btn-flip-v').addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (c) store.updateClip(c.id, (cl) => { cl.transform.flipV = !cl.transform.flipV; }, true);
});
document.getElementById('select-transition').addEventListener('change', (e) => {
  const c = getSelectedVideoClip();
  if (c) store.updateClip(c.id, (cl) => { cl.transitionIn = e.target.value; }, true);
});

// Reset buttons on Clip tab
document.querySelectorAll('[data-reset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const c = getSelectedVideoClip();
    if (!c) return;
    const key = btn.dataset.reset;
    store.updateClip(c.id, (cl) => {
      if (key === 'speed') { cl.speed = 1; cl.duration = Number(Math.max(0.2, cl.sourceOut - cl.sourceIn).toFixed(3)); }
      else if (key === 'opacity') cl.opacity = 1;
      else if (key === 'crop') { cl.transform.cropL = 0; cl.transform.cropR = 0; cl.transform.cropT = 0; cl.transform.cropB = 0; }
      else cl.transform[key] = DEFAULT_TRANSFORM[key];
    }, true);
  });
});

// Text controls
document.getElementById('input-text-content').addEventListener('input', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') {
    store.updateClip(found.clip.id, (c) => { c.style.content = e.target.value; c.name = e.target.value.slice(0, 18) || 'Text'; });
  }
});
document.getElementById('sl-text-size').addEventListener('input', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') store.updateClip(found.clip.id, (c) => { c.style.fontSize = Number(e.target.value); });
});
document.getElementById('sl-text-y').addEventListener('input', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') store.updateClip(found.clip.id, (c) => { c.style.yOffset = Number(e.target.value); });
});
document.getElementById('input-text-color').addEventListener('input', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') store.updateClip(found.clip.id, (c) => { c.style.color = e.target.value; });
});
document.getElementById('chk-text-behind').addEventListener('change', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') store.updateClip(found.clip.id, (c) => { c.style.behindSubject = e.target.checked; }, true);
});
document.getElementById('chk-text-bg').addEventListener('change', (e) => {
  const found = store.getSelectedClip();
  if (found?.clip.kind === 'text') store.updateClip(found.clip.id, (c) => { c.style.showBg = e.target.checked; }, true);
});

// Color sliders & reset
const colorBindings = [
  ['sl-shadow', 'out-shadow', 'shadowLift', (v) => `${Math.round(v * 100)}%`],
  ['sl-exposure', 'out-exposure', 'exposure', (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`],
  ['sl-contrast', 'out-contrast', 'contrast', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
  ['sl-saturation', 'out-saturation', 'saturation', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
  ['sl-warmth', 'out-warmth', 'warmth', (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`],
  ['sl-clarity', 'out-clarity', 'clarity', (v) => `${Math.round(v * 100)}%`],
  ['sl-ocr-crisp', 'out-ocr-crisp', 'ocrCrisp', (v) => `${Math.round(v * 100)}%`],
  ['sl-halation', 'out-halation', 'halation', (v) => `${Math.round(v * 100)}%`],
  ['sl-spotlight', 'out-spotlight', 'spotlight', (v) => `${Math.round(v * 100)}%`],
  ['sl-grain', 'out-grain', 'grain', (v) => `${Math.round(v * 100)}%`],
];
for (const [id, oid, key, fmt] of colorBindings) {
  document.getElementById(id).addEventListener('input', (e) => {
    const c = getSelectedVideoClip();
    if (!c) return;
    const val = Number(e.target.value);
    document.getElementById(oid).textContent = fmt(val);
    store.updateClip(c.id, (cl) => { cl.color[key] = val; });
    updateCompareUI();
  });
}
document.querySelectorAll('[data-color-reset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const c = getSelectedVideoClip();
    if (c) store.updateClip(c.id, (cl) => { cl.color[btn.dataset.colorReset] = DEFAULT_COLOR[btn.dataset.colorReset]; }, true);
  });
});
document.querySelectorAll('#lut-grid .preset-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    const c = getSelectedVideoClip();
    if (c) store.updateClip(c.id, (cl) => { cl.color.lut = btn.dataset.lut; }, true);
  });
});
document.getElementById('btn-reset').addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (c) {
    store.updateClip(c.id, (cl) => { cl.color = { ...DEFAULT_COLOR }; }, true);
    showToast('Color reset for selected clip.');
  }
});

// Meitu Retouch sliders & reset
const retouchBindings = [
  ['sl-retouch-smooth', 'out-retouch-smooth', 'skinSmooth'],
  ['sl-retouch-bright', 'out-retouch-bright', 'skinBrighten'],
  ['sl-retouch-blemish', 'out-retouch-blemish', 'blemishClean'],
  ['sl-retouch-blush', 'out-retouch-blush', 'rosyBlush'],
  ['sl-retouch-lip', 'out-retouch-lip', 'lipTint'],
  ['sl-retouch-teeth', 'out-retouch-teeth', 'teethWhiten'],
  ['sl-retouch-slim', 'out-retouch-slim', 'slimFace'],
  ['sl-retouch-vline', 'out-retouch-vline', 'vLineChin'],
  ['sl-retouch-eyes', 'out-retouch-eyes', 'enlargeEyes'],
  ['sl-retouch-nose', 'out-retouch-nose', 'slimNose'],
  ['sl-retouch-legs', 'out-retouch-legs', 'longLegs'],
  ['sl-retouch-waist', 'out-retouch-waist', 'slimWaist'],
  ['sl-retouch-shoulders', 'out-retouch-shoulders', 'narrowShoulders'],
];
for (const [id, oid, key] of retouchBindings) {
  document.getElementById(id).addEventListener('input', (e) => {
    const c = getSelectedVideoClip();
    if (!c) return;
    const val = Number(e.target.value);
    document.getElementById(oid).textContent = `${Math.round(val * 100)}%`;
    store.updateClip(c.id, (cl) => { cl.retouch[key] = val; });
    landmarkTracker.ensureLoaded();
  });
}
document.querySelectorAll('[data-retouch-reset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const c = getSelectedVideoClip();
    if (c) store.updateClip(c.id, (cl) => { cl.retouch[btn.dataset.retouchReset] = 0; }, true);
  });
});
document.getElementById('btn-reset-beauty').addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (c) store.updateClip(c.id, (cl) => { cl.retouch = { ...DEFAULT_RETOUCH }; }, true);
  showToast('Reset Face & Body Retouch.');
});

// Audio controls & Extract Audio
document.getElementById('sl-aud-vol').addEventListener('input', (e) => {
  const f = store.getSelectedClip();
  if (f?.clip.kind === 'audio') {
    store.updateClip(f.clip.id, (c) => { c.volume = Number(e.target.value); });
    if (isPlaying) audioMixer.schedulePlayback(store.project, store.project.ui.playhead);
  }
});
document.getElementById('sl-aud-fadein').addEventListener('input', (e) => {
  const f = store.getSelectedClip();
  if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.fadeIn = Number(e.target.value); });
});
document.getElementById('sl-aud-fadeout').addEventListener('input', (e) => {
  const f = store.getSelectedClip();
  if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.fadeOut = Number(e.target.value); });
});
document.getElementById('btn-aud-mute').addEventListener('click', () => {
  const f = store.getSelectedClip();
  if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.muted = !c.muted; }, true);
});
document.getElementById('sl-voice-clean').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  document.getElementById('out-voice-clean').textContent = `${Math.round(v * 100)}%`;
  store.setAudioMaster({ voiceClean: v });
  audioMixer.applyMasterParams(store.project.audioMaster);
});
document.getElementById('sl-voice-boost').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  document.getElementById('out-voice-boost').textContent = `${Math.round(v * 100)}%`;
  store.setAudioMaster({ voiceBoost: v });
  audioMixer.applyMasterParams(store.project.audioMaster);
});
document.getElementById('chk-studio-audio').addEventListener('change', (e) => {
  store.setAudioMaster({ studioReverb: e.target.checked });
  audioMixer.applyMasterParams(store.project.audioMaster);
});
document.getElementById('btn-extract-audio').addEventListener('click', async () => {
  const clip = getSelectedVideoClip();
  if (!clip) return;
  const asset = store.getAsset(clip.assetId);
  showToast('Extracting audio stream via FFmpeg…');
  try {
    const res = await audioMixer.extractAudioFromVideoAsset(asset);
    if (!res.hasAudio) {
      showToast(res.message || 'No audio track found in this clip.', 'info');
      return;
    }
    store.addAsset(res.asset);
    store.addClip('audio_main', createAudioClip({
      assetId: res.asset.id,
      name: res.asset.name,
      startTime: clip.startTime,
      sourceIn: 0,
      sourceOut: res.asset.duration,
      colorTag: '#10b981',
    }));
    store.updateClip(clip.id, (c) => { c.muted = true; }, true);
    showToast('Extracted audio onto Track A1!', 'vip');
  } catch (err) {
    showToast(`Extract failed: ${err.message}`, 'error');
  }
});

// AI Masking, Object Removal & Cutout Jobs
document.getElementById('chk-mask-active').addEventListener('change', (e) => {
  maskTool.setEnabled(e.target.checked);
  if (e.target.checked && isPlaying) togglePlay();
  updateCompareUI();
});
document.querySelectorAll('[data-mask-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-mask-mode]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    maskTool.setMode(btn.dataset.maskMode);
  });
});
document.getElementById('sl-brush-size').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  document.getElementById('out-brush-size').textContent = `${v}px`;
  maskTool.setBrushSize(v);
});
document.getElementById('btn-mask-undo').addEventListener('click', () => maskTool.undoStroke());
document.getElementById('btn-mask-clear').addEventListener('click', () => maskTool.clear());

document.getElementById('btn-run-inpaint').addEventListener('click', async () => {
  const clip = getSelectedVideoClip();
  if (!clip) { showToast('Select a video clip first.', 'error'); return; }
  const asset = store.getAsset(clip.assetId);
  const maskTimeSec = Math.max(clip.sourceIn, clip.sourceIn + (store.project.ui.playhead - clip.startTime) * (clip.speed || 1));

  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = 'AI Tracking & Removing Object…';
  exportProgressFillEl.style.width = '3%';
  try {
    const job = await maskTool.runVideoInpaint({
      asset,
      clip,
      maskTimeSec,
      onProgress: (pct, msg) => {
        exportProgressFillEl.style.width = `${pct}%`;
        exportProgressTextEl.textContent = `${pct}% • ${msg}`;
      },
    });
    store.replaceClipAsset(clip.id, {
      name: `${clip.name} (Cleaned)`,
      url: job.output_url,
      sampleUrl: job.output_url,
      duration: job.result?.duration_sec || clip.duration,
      width: job.result?.width || asset.width,
      height: job.result?.height || asset.height,
      kind: 'video',
    }, 'AI Object Erase');
    maskTool.clear();
    document.getElementById('chk-mask-active').checked = false;
    maskTool.setEnabled(false);
    showToast('Object erased & tracked across clip!', 'vip');
  } catch (err) {
    showToast(`AI Erase failed: ${err.message}`, 'error');
  } finally {
    exportOverlayEl.classList.add('hidden');
  }
});

document.getElementById('chk-live-cutout').addEventListener('change', (e) => {
  const clip = getSelectedVideoClip();
  if (!clip) return;
  store.updateClip(clip.id, (c) => { c.cutout.enabled = e.target.checked; }, true);
  if (e.target.checked) landmarkTracker.ensureLoaded();
});
document.getElementById('select-cutout-bg').addEventListener('change', (e) => {
  const clip = getSelectedVideoClip();
  if (clip) store.updateClip(clip.id, (c) => { c.cutout.mode = e.target.value; }, true);
});
document.getElementById('input-cutout-color').addEventListener('input', (e) => {
  const clip = getSelectedVideoClip();
  if (clip) store.updateClip(clip.id, (c) => { c.cutout.bgColor = e.target.value; });
});
document.getElementById('btn-run-cutout').addEventListener('click', async () => {
  const clip = getSelectedVideoClip();
  if (!clip) return;
  const asset = store.getAsset(clip.assetId);
  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = 'Baking Auto Cutout Clip…';
  exportProgressFillEl.style.width = '3%';
  try {
    const job = await maskTool.runVideoCutout({
      asset,
      clip,
      bgMode: document.getElementById('select-cutout-bg').value,
      bgColor: document.getElementById('input-cutout-color').value,
      onProgress: (pct, msg) => {
        exportProgressFillEl.style.width = `${pct}%`;
        exportProgressTextEl.textContent = `${pct}% • ${msg}`;
      },
    });
    store.replaceClipAsset(clip.id, {
      name: `${clip.name} (Cutout)`,
      url: job.output_url,
      sampleUrl: job.output_url,
      duration: job.result?.duration_sec || clip.duration,
      width: job.result?.width || asset.width,
      height: job.result?.height || asset.height,
      kind: 'video',
    }, 'AI Cutout');
    showToast('Cutout MP4 baked onto Timeline!', 'vip');
  } catch (err) {
    showToast(`Cutout failed: ${err.message}`, 'error');
  } finally {
    exportOverlayEl.classList.add('hidden');
  }
});

// Transport & Timeline Actions
btnPlay.addEventListener('click', togglePlay);
document.getElementById('btn-step-back').addEventListener('click', () => { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead - 1 / 30); });
document.getElementById('btn-step-fwd').addEventListener('click', () => { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead + 1 / 30); });
btnLoop.addEventListener('click', () => {
  store.project.ui.loop = !store.project.ui.loop;
  btnLoop.classList.toggle('active', store.project.ui.loop);
});
btnUndo.addEventListener('click', () => store.undo());
btnRedo.addEventListener('click', () => store.redo());

document.getElementById('btn-tl-split').addEventListener('click', () => {
  const res = store.splitClipAtPlayhead();
  if (res) showToast('Split clip at playhead!');
  else showToast('Move playhead inside a clip to split.', 'info');
});
document.getElementById('btn-tl-dup').addEventListener('click', () => {
  const id = store.project.ui.selectedClipId;
  if (id) store.duplicateClip(id);
});
document.getElementById('btn-tl-left').addEventListener('click', () => {
  const id = store.project.ui.selectedClipId;
  if (id) store.reorderClip(id, -1);
});
document.getElementById('btn-tl-right').addEventListener('click', () => {
  const id = store.project.ui.selectedClipId;
  if (id) store.reorderClip(id, 1);
});
document.getElementById('btn-tl-delete').addEventListener('click', () => {
  const id = store.project.ui.selectedClipId;
  if (id) store.deleteClip(id);
});
document.getElementById('chk-ripple').addEventListener('change', (e) => store.setRippleDelete(e.target.checked));
document.getElementById('sl-tl-zoom').addEventListener('input', (e) => store.setZoom(Number(e.target.value)));

document.querySelectorAll('[data-toggle-hide]').forEach((btn) => {
  btn.addEventListener('click', () => store.toggleTrackHidden(btn.dataset.toggleHide));
});
document.querySelectorAll('[data-toggle-mute]').forEach((btn) => {
  btn.addEventListener('click', () => {
    store.toggleTrackMute(btn.dataset.toggleMute);
    if (isPlaying) audioMixer.schedulePlayback(store.project, store.project.ui.playhead);
  });
});

// Quick Add buttons
document.getElementById('btn-add-pip').addEventListener('click', () => {
  if (samples.length) {
    appendSampleToTimeline(samples[samples.length - 1], true);
    showToast('Added PIP Overlay on Track V2!', 'vip');
  }
});
document.getElementById('btn-add-text').addEventListener('click', () => {
  store.addClip('text_overlay', createTextClip({ content: 'Lumina Studio', startTime: store.project.ui.playhead, duration: 2.5 }));
  switchTab('clip');
  showToast('Added Text layer on Track T1!');
});
document.getElementById('btn-add-fx').addEventListener('click', () => {
  store.addClip('effect_adj', createEffectClip({ name: 'Cinema Glow FX', startTime: store.project.ui.playhead, duration: 2.5 }));
  showToast('Added FX Adjustment layer!');
});
document.getElementById('btn-add-music').addEventListener('click', () => switchTab('audio'));

// Magic Toolbar Buttons
document.getElementById('btn-magic-sharpen').addEventListener('click', (e) => {
  const c = getSelectedVideoClip();
  if (!c) return;
  const on = (c.color.ocrCrisp || 0) < 0.5;
  store.updateClip(c.id, (cl) => { cl.color.ocrCrisp = on ? 0.85 : 0.1; cl.color.clarity = on ? 0.55 : 0.22; }, true);
  e.currentTarget.classList.toggle('active', on);
  showToast(on ? '✦ HD Super-Sharpen ON!' : 'HD Sharpen reset', on ? 'vip' : 'info');
});
document.getElementById('btn-magic-beauty').addEventListener('click', (e) => {
  const c = getSelectedVideoClip();
  if (!c) return;
  const on = (c.retouch.skinSmooth || 0) < 0.3;
  store.updateClip(c.id, (cl) => {
    cl.retouch.skinSmooth = on ? 0.62 : 0;
    cl.retouch.skinBrighten = on ? 0.28 : 0;
    cl.retouch.rosyBlush = on ? 0.48 : 0;
    cl.retouch.slimFace = on ? 0.26 : 0;
  }, true);
  landmarkTracker.ensureLoaded();
  e.currentTarget.classList.toggle('active', on);
  showToast(on ? '✿ Meitu Beauty + Face Sculpt ON!' : 'Beauty OFF', on ? 'vip' : 'info');
});
document.getElementById('btn-magic-auto').addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (!c) return;
  const p = VIRAL_PRESETS.find((x) => x.id === 'teal_orange') || VIRAL_PRESETS[0];
  store.updateClip(c.id, (cl) => {
    Object.assign(cl.color, p.video);
    cl.retouch.skinSmooth = Math.max(cl.retouch.skinSmooth, 0.28);
  }, true);
  showToast('★ Auto Cinema Grade applied!', 'vip');
});

// View Modes & Hold B/A
document.querySelectorAll('#view-mode-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#view-mode-group .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    viewMode = btn.dataset.mode;
    updateCompareUI();
  });
});
const btnHold = document.getElementById('btn-hold-compare');
btnHold.addEventListener('pointerdown', () => { holdBefore = true; btnHold.classList.add('active'); updateCompareUI(); });
window.addEventListener('pointerup', () => { if (holdBefore) { holdBefore = false; btnHold.classList.remove('active'); updateCompareUI(); } });

// Split & Spotlight dragging
let dragObj = null;
splitLineEl.addEventListener('pointerdown', (e) => { dragObj = 'split'; splitLineEl.setPointerCapture(e.pointerId); });
spotOrbEl.addEventListener('pointerdown', (e) => { dragObj = 'orb'; spotOrbEl.setPointerCapture(e.pointerId); });
window.addEventListener('pointermove', (e) => {
  if (!dragObj) return;
  const rect = viewportEl.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  if (dragObj === 'split') {
    splitX = Math.max(0.05, Math.min(0.95, x));
  } else if (dragObj === 'orb') {
    const c = getSelectedVideoClip();
    if (c) store.updateClip(c.id, (cl) => { cl.color.spotX = x; cl.color.spotY = y; });
  }
  updateCompareUI();
});
window.addEventListener('pointerup', () => { dragObj = null; });

// File Uploads & Project Save/Load
const fileInput = document.getElementById('file-input');
document.getElementById('btn-upload').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    if (!file.type.startsWith('video/')) continue;
    const id = uid('vid');
    const url = URL.createObjectURL(file);
    store.addAsset({ id, name: file.name, url, file, duration: 4.0, kind: 'video' });
    const clip = createVideoClip({ assetId: id, name: file.name, startTime: store.getTrackEnd('video_main'), sourceIn: 0, sourceOut: 4.0 });
    store.addClip('video_main', clip);
    const v = getOrCreateVideo(id, 'main');
    if (v) {
      v.addEventListener('loadedmetadata', () => {
        const dur = Number((v.duration || 4.0).toFixed(3));
        store.updateClip(clip.id, (c) => {
          c.sourceOut = dur;
          c.duration = Number((dur / Math.max(0.25, c.speed || 1)).toFixed(3));
        });
      }, { once: true });
    }
  }
  if (files.length) showToast(`Imported ${files.length} clip(s) onto timeline!`, 'vip');
  e.target.value = '';
});

const audioInput = document.getElementById('audio-file-input');
document.getElementById('btn-upload-audio').addEventListener('click', () => audioInput.click());
audioInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const asset = await audioMixer.decodeFile(file, uid('aud_a'));
    store.addAsset(asset);
    store.addClip('audio_main', createAudioClip({ assetId: asset.id, name: file.name, startTime: store.project.ui.playhead, sourceIn: 0, sourceOut: asset.duration }));
    showToast(`Imported audio "${file.name}"!`, 'vip');
  } catch (err) {
    showToast(`Audio import failed: ${err.message}`, 'error');
  }
});

document.getElementById('btn-save-project').addEventListener('click', () => {
  const blob = new Blob([store.toJSON()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${store.project.title.toLowerCase().replace(/\s+/g, '-')}.lumina.json`;
  a.click();
  showToast('Saved Timeline Project JSON!', 'vip');
});
const projInput = document.getElementById('project-file-input');
document.getElementById('btn-load-project').addEventListener('click', () => projInput.click());
projInput.addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  try {
    store.loadJSON(await f.text());
    showToast('Loaded Timeline Project JSON!', 'vip');
  } catch (err) {
    showToast(`Invalid JSON: ${err.message}`, 'error');
  }
});

// Snapshot & Multi-Track Exports
document.getElementById('btn-grab-frame').addEventListener('click', async () => {
  try {
    const snap = await exportFrameSnapshot({
      compositorSourceCanvas: canvasEl,
      frameStyle: store.project.canvas.frameStyle,
      format: 'png',
    });
    showToast(`Saved ${snap.filename}!`, 'vip');
  } catch (err) {
    showToast(`Snapshot failed: ${err.message}`, 'error');
  }
});

async function runExport(isVip) {
  if (isVip) {
    const auth = await checkout.authorizeVipExport();
    if (!auth.ok) { checkout.openCheckout(() => runExport(true)); return; }
  }
  if (isPlaying) togglePlay();
  exportAbort = new AbortController();
  const targetRes = document.getElementById('select-export-res').value;
  const fps = Number(document.getElementById('select-export-fps').value) || 30;
  const bitrateMbps = Number(document.getElementById('select-export-bitrate').value) || 10;
  const videoFormat = document.getElementById('select-video-format').value;

  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = isVip
    ? `Mastering VIP ${targetRes.toUpperCase()} (${fps}fps)…`
    : `Exporting Free Clean HD (${Math.min(30, fps)}fps)…`;
  exportProgressFillEl.style.width = '2%';

  try {
    const res = await exportMultiTrackTimeline({
      store,
      audioMixer,
      getVideoForAsset: async (assetId, slot) => getOrCreateVideo(assetId, slot),
      landmarkTracker,
      isVip,
      vipToken: checkout.token || '',
      targetRes: isVip ? targetRes : (targetRes === '4k' ? '1080p' : targetRes),
      fps: isVip ? fps : Math.min(30, fps),
      bitrateMbps,
      videoFormat,
      frameStyle: store.project.canvas.frameStyle,
      signal: exportAbort.signal,
      onProgress: (p, txt) => {
        exportProgressFillEl.style.width = `${Math.round(p * 100)}%`;
        exportProgressTextEl.textContent = txt;
      },
    });
    showToast(`Exported ${res.filename} (${res.engine})!`, isVip ? 'vip' : 'info');
  } catch (err) {
    showToast(`Export error: ${err.message}`, 'error');
  } finally {
    exportOverlayEl.classList.add('hidden');
    exportAbort = null;
  }
}

document.getElementById('btn-export-free').addEventListener('click', () => runExport(false));
document.getElementById('btn-export-vip').addEventListener('click', () => runExport(true));
document.getElementById('btn-cancel-export').addEventListener('click', () => exportAbort?.abort());

// Keyboard Shortcuts (CapCut Standard)
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 's' || e.key === 'S') { e.preventDefault(); document.getElementById('btn-tl-split').click(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); document.getElementById('btn-tl-delete').click(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); store.undo(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); store.redo(); }
  else if (e.key === ',') { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead - 1 / 30); }
  else if (e.key === '.') { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead + 1 / 30); }
});

// --- Main 60fps Compositor Render Loop ---
function tick(now) {
  const dt = Math.min(0.05, (now - lastWallTs) / 1000);
  lastWallTs = now;
  const totalDur = store.getTotalDuration();

  if (isPlaying) {
    let nextT = store.project.ui.playhead + dt;
    if (nextT >= totalDur) {
      if (store.project.ui.loop) {
        nextT = 0;
        audioMixer.schedulePlayback(store.project, 0);
      } else {
        nextT = totalDur;
        togglePlay();
      }
    }
    store.setPlayhead(nextT);
  }

  const t = store.project.ui.playhead;
  const active = store.getActiveClipsAt(t);
  let mainSource = null;
  let mainSrcW = 640;
  let mainSrcH = 360;

  if (active.mainClip) {
    const vid = getOrCreateVideo(active.mainClip.assetId, 'main');
    if (vid) {
      const targetSrc = Math.max(0, active.mainClip.sourceIn + (t - active.mainClip.startTime) * (active.mainClip.speed || 1));
      if (Math.abs((vid.currentTime || 0) - targetSrc) > (isPlaying ? 0.14 : 0.04)) {
        try { vid.currentTime = targetSrc; } catch { /* ignore */ }
      }
      vid.muted = Boolean(active.mainClip.muted);
      vid.playbackRate = Math.max(0.25, Math.min(4.0, Number(active.mainClip.speed || 1)));
      if (isPlaying && vid.paused) vid.play().catch(() => {});
      if (!isPlaying && !vid.paused) vid.pause();
      if (vid.readyState >= 2) {
        mainSource = vid;
        mainSrcW = vid.videoWidth || 640;
        mainSrcH = vid.videoHeight || 360;
      }
    }
  }

  // Run Face/Pose/Cutout tracking when needed
  let anchors = landmarkTracker.getAnchors();
  let segMask = null;
  if (mainSource && active.mainClip) {
    const r = active.mainClip.retouch || {};
    const needFace = Boolean(r.slimFace || r.vLineChin || r.enlargeEyes || r.slimNose || r.rosyBlush || r.lipTint || r.teethWhiten);
    const needPose = Boolean(r.longLegs || r.slimWaist || r.narrowShoulders);
    const needSeg = Boolean(active.mainClip.cutout?.enabled);
    if (needFace || needPose || needSeg) {
      anchors = landmarkTracker.detect(mainSource, now, { needFace, needPose, needSeg });
      if (needSeg) segMask = landmarkTracker.getMaskCanvas();
      aiBadgeEl.textContent = landmarkTracker.status === 'ready'
        ? (anchors.detected ? 'AI Tracked ●' : 'AI Ready ○')
        : (landmarkTracker.status === 'loading' ? 'Loading AI…' : 'Smart Fallback');
      aiBadgeEl.classList.toggle('active', landmarkTracker.status === 'ready' && anchors.detected);
    }
  }

  // Overlay PIP clips
  const overlayEntries = [];
  for (const ov of active.overlayClips) {
    const ovVid = getOrCreateVideo(ov.assetId, ov.id);
    if (ovVid && ovVid.readyState >= 2) {
      const ovT = Math.max(0, ov.sourceIn + (t - ov.startTime) * (ov.speed || 1));
      if (Math.abs((ovVid.currentTime || 0) - ovT) > 0.14) {
        try { ovVid.currentTime = ovT; } catch { /* ignore */ }
      }
      overlayEntries.push({ clip: ov, source: ovVid });
    }
  }

  compositor.compose({
    mainSource,
    mainClip: active.mainClip,
    mainSrcW,
    mainSrcH,
    overlayEntries,
    effectClips: active.effectClips,
    textClips: active.textClips,
    aspect: store.project.canvas.aspect || 'original',
    anchors,
    segMaskCanvas: segMask,
    timelineTime: t,
    viewMode: holdBefore ? 'before' : viewMode,
    splitX,
  });

  timecodeEl.textContent = `${fmtTime(t)} / ${fmtTime(totalDur)}`;
  requestAnimationFrame(tick);
}

// Fetch live backend AI provider status
fetch('../api/health')
  .then((r) => (r.ok ? r.json() : null))
  .then((h) => {
    if (!h) return;
    const note = document.getElementById('ai-provider-note');
    if (note && h.ai_providers) {
      note.textContent = `Engine: ${h.ai_providers.active_provider} • FFmpeg H.264: ${h.ffmpeg_available ? 'Ready' : 'Offline'}`;
    }
  })
  .catch(() => {});

// Boot
initI18n();
initPresetsAndExportUI();
checkout.verifyStoredPass();
initSamples();
// Deep links from Hub (?tool=beauty|sharpen|erase|cutout) & AI Video Generator (?import_job=<id>)
(async () => {
  const params = new URLSearchParams(window.location.search);
  const tool = params.get('tool');
  if (tool === 'beauty') switchTab('beauty');
  else if (tool === 'erase' || tool === 'cutout') switchTab('ai');
  else if (tool === 'sharpen') switchTab('color');

  const importJobId = params.get('import_job');
  if (importJobId) {
    try {
      const jr = await fetch(`../api/jobs/${encodeURIComponent(importJobId)}`);
      if (!jr.ok) return;
      const jd = await jr.json();
      const handoff = jd?.result?.timeline_handoff;
      if (!handoff?.video_asset_id) return;
      const vr = await fetch(`../api/assets/${encodeURIComponent(handoff.video_asset_id)}`);
      if (!vr.ok) return;
      const vAsset = (await vr.json()).asset;
      if (!vAsset) return;
      store.addAsset({
        id: vAsset.id,
        name: vAsset.name,
        url: vAsset.url,
        sampleUrl: vAsset.url,
        duration: vAsset.metadata?.duration_sec || 4.0,
        width: vAsset.metadata?.width || 720,
        height: vAsset.metadata?.height || 1280,
        kind: 'video',
      });
      const vStart = store.getTrackEnd('video_main');
      const vClip = createVideoClip({
        assetId: vAsset.id,
        name: vAsset.name,
        startTime: vStart,
        sourceIn: 0,
        sourceOut: vAsset.metadata?.duration_sec || 4.0,
        sampleUrl: vAsset.url,
      });
      store.addClip('video_main', vClip);
      getOrCreateVideo(vAsset.id, 'main');

      if (handoff.audio_asset_id) {
        const ar = await fetch(`../api/assets/${encodeURIComponent(handoff.audio_asset_id)}`);
        if (ar.ok) {
          const aAsset = (await ar.json()).asset;
          if (aAsset) {
            const decoded = await audioMixer.decodeUrl(aAsset.url, aAsset.id, aAsset.name);
            store.addAsset(decoded);
            store.addClip('audio_main', createAudioClip({
              assetId: decoded.id,
              name: decoded.name,
              startTime: vStart,
              sourceIn: 0,
              sourceOut: decoded.duration,
              colorTag: '#10b981',
            }));
          }
        }
      }

      if (Array.isArray(handoff.captions)) {
        for (const cap of handoff.captions) {
          const dur = Math.max(0.4, Number(cap.end || 1.5) - Number(cap.start || 0));
          store.addClip('text_overlay', createTextClip({
            content: String(cap.text || ''),
            startTime: vStart + Number(cap.start || 0),
            duration: dur,
          }));
        }
      }
      store.selectClip(vClip.id);
      syncCanvasResolution();
      showToast('Imported AI Video + Audio + Captions onto Timeline!', 'vip');
    } catch (err) {
      showToast(`Handoff error: ${err.message}`, 'error');
    }
  }
})();
requestAnimationFrame(tick);
