/**
 * CineGrade Pro — Flagship 4-Region Resizable NLE Controller (v3.0)
 * Wires Dynamic Multi-Track Timeline, Left Insertion Dock (Drag & Drop + '+' buttons),
 * Context Menus, Transition Seams, Voiceover Recorder, Auto Captions,
 * Meitu Face/Body Warp, AI Object Removal, Shared Asset Store & FFmpeg MP4 Export.
 */

import {
  DEFAULT_COLOR,
  DEFAULT_RETOUCH,
  DEFAULT_TRANSFORM,
  createAudioClip,
  createColorClip,
  createEffectClip,
  createImageClip,
  createStickerClip,
  createTextClip,
  createVideoClip,
  uid,
} from './timeline/project-schema.js';
import { ProjectStore } from './timeline/project-store.js';
import { TimelineUI } from './timeline/timeline-ui.js';
import { AudioMixer } from './audio/audio-mixer.js';
import { LandmarkTracker } from './ai/landmark-tracker.js';
import { MaskTool } from './ai/mask-tool.js';
import { VideoCompositor } from './render/compositor.js';
import { exportFrameSnapshot, exportMultiTrackTimeline } from './export/export-pipeline.js';
import { VideoCheckoutManager } from './checkout.js';
import { initLayoutResizers } from './ui/layout-resizer.js';
import { InsertionDock } from './ui/insertion-dock.js';
import { ContextMenuController } from './ui/context-menu.js';
import { StageInteractor } from './ui/stage-interactor.js';
import { hasKeyframeAt, toggleClipKeyframe } from './timeline/keyframe-engine.js';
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

const videoPool = new Map(); // slot:assetId -> { el, url }
const imagePool = new Map(); // assetId -> { el, url }
let samples = [];
let isPlaying = false;
let isRecordingVo = false;
let voStartTimeline = 0;
let lastWallTs = performance.now();
let viewMode = 'after';
let holdBefore = false;
let splitX = 0.5;
let previewSpeed = 1.0;
let previewZoom = 'fit';
let exportAbort = null;
let toastTimer = null;
let lastSelectedClipId = null;
const filmstripInflight = new Set();

// DOM refs
const canvasEl = document.getElementById('video-canvas');
const maskCanvasEl = document.getElementById('mask-canvas');
const viewportEl = document.getElementById('viewport');
const emptyHintEl = document.getElementById('empty-stage-hint');
const sourceBadgeEl = document.getElementById('source-badge');
const aiBadgeEl = document.getElementById('ai-tracking-badge');
const saveStatusEl = document.getElementById('save-status-pill');
const titleInputEl = document.getElementById('project-title-input');
const splitLineEl = document.getElementById('split-line');
const spotOrbEl = document.getElementById('spot-orb');
const tagBeforeEl = document.getElementById('tag-before');
const tagAfterEl = document.getElementById('tag-after');
const btnPlay = document.getElementById('btn-play');
const btnLoop = document.getElementById('btn-loop');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnRecVo = document.getElementById('btn-rec-vo');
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
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
}

function fmtSmpte(sec, fps = 30) {
  const s = Math.max(0, Number(sec) || 0);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  const ff = String(Math.floor((s % 1) * fps)).padStart(2, '0');
  return `${hh}:${mm}:${ss}:${ff}`;
}

function cleanupUnusedObjectUrls() {
  const referenced = new Set();
  for (const tr of store.project.tracks) {
    for (const c of tr.clips) {
      if (c.assetId) referenced.add(c.assetId);
    }
  }
  for (const [key, entry] of Array.from(videoPool.entries())) {
    const aid = key.split(':').slice(1).join(':');
    if (!referenced.has(aid)) {
      try { entry.el.pause(); entry.el.src = ''; } catch { /* ignore */ }
      if (entry.url && entry.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
      }
      videoPool.delete(key);
    }
  }
  for (const [aid, entry] of Array.from(imagePool.entries())) {
    if (!referenced.has(aid)) {
      if (entry.url && entry.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(entry.url); } catch { /* ignore */ }
      }
      imagePool.delete(aid);
    }
  }
}

async function extractVideoFilmstrip(asset) {
  if (!asset || asset.kind !== 'video' || !asset.url || (Array.isArray(asset.thumbs) && asset.thumbs.length)) return;
  if (filmstripInflight.has(asset.id)) return;
  filmstripInflight.add(asset.id);
  try {
    const vid = document.createElement('video');
    vid.crossOrigin = 'anonymous';
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = 'auto';
    vid.src = asset.url;
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('timeout')), 5000);
      vid.onloadedmetadata = () => { clearTimeout(to); resolve(); };
      vid.onerror = () => { clearTimeout(to); reject(new Error('video error')); };
    });
    const dur = Math.max(0.5, Number(vid.duration || asset.duration || 4.0));
    const cw = 96;
    const ch = 54;
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext('2d');
    const thumbs = [];
    for (const frac of [0.12, 0.38, 0.64, 0.88]) {
      vid.currentTime = Math.min(dur - 0.05, dur * frac);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1200);
        vid.onseeked = () => { clearTimeout(timer); resolve(); };
      });
      ctx.drawImage(vid, 0, 0, cw, ch);
      thumbs.push(cv.toDataURL('image/jpeg', 0.65));
    }
    asset.thumbs = thumbs;
    if (store.project.assets[asset.id]) {
      store.project.assets[asset.id].thumbs = thumbs;
    }
    timelineUI.render();
  } catch {
    /* keep styled bars fallback if browser blocks canvas readback */
  } finally {
    filmstripInflight.delete(asset.id);
  }
}

function getOrCreateVideo(assetId, slot = 'main') {
  const asset = store.getAsset(assetId);
  if (!asset || !asset.url) return null;
  const key = `${slot}:${assetId}`;
  const existing = videoPool.get(key);
  if (existing && existing.url === asset.url) return existing.el;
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
  videoPool.set(key, { el: vid, url: asset.url });
  if (slot === 'main') audioMixer.attachVideoElement(vid);
  return vid;
}

function getOrCreateImage(assetId) {
  const asset = store.getAsset(assetId);
  if (!asset || !asset.url) return null;
  const existing = imagePool.get(assetId);
  if (existing && existing.url === asset.url) return existing.el;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = asset.url;
  imagePool.set(assetId, { el: img, url: asset.url });
  return img;
}

function getSelectedVideoClip() {
  const f = store.getSelectedClip();
  if (f && (f.clip.kind === 'video' || f.clip.kind === 'image' || f.clip.kind === 'color')) return f.clip;
  return store.getTrack('video_main')?.clips[0] || null;
}

function findOrCreateSfxTrack() {
  return store.getTrack('audio_sfx') || store.getTrack('audio_main') || store.addTrack('audio');
}

function findOrCreateOverlayTrack() {
  return store.getTrack('video_overlay') || store.addTrack('video');
}

function syncCanvasResolution() {
  const firstClip = getSelectedVideoClip() || store.getTrack('video_main')?.clips[0];
  const asset = firstClip ? store.getAsset(firstClip.assetId) : null;
  const dims = computeExactDimensions({
    srcW: asset?.width || 1280,
    srcH: asset?.height || 720,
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
  if (active.mainClip && active.mainClip.kind === 'video') {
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
    stageInteractor.hide();
    if (store.project.ui.playhead >= store.getTotalDuration() - 0.05) store.setPlayhead(0);
    audioMixer.schedulePlayback(store.project, store.project.ui.playhead);
  } else {
    pauseAllVideos();
    audioMixer.stopAllScheduled();
  }
  updateCompareUI();
}

async function toggleVoiceoverRecording() {
  if (!isRecordingVo) {
    try {
      await audioMixer.startVoiceoverCapture();
      isRecordingVo = true;
      voStartTimeline = store.project.ui.playhead;
      btnRecVo.classList.add('rec-active');
      btnRecVo.innerHTML = '■ Stop VO';
      if (!isPlaying) togglePlay();
      showToast('Recording live voiceover…', 'vip');
    } catch (err) {
      showToast(`Mic error: ${err.message}`, 'error');
    }
  } else {
    isRecordingVo = false;
    btnRecVo.classList.remove('rec-active');
    btnRecVo.innerHTML = '● Voiceover';
    if (isPlaying) togglePlay();
    const asset = await audioMixer.stopVoiceoverCapture();
    if (asset) {
      store.addAsset(asset);
      const track = findOrCreateSfxTrack();
      store.addClip(track.id, createAudioClip({
        assetId: asset.id,
        name: asset.name,
        startTime: voStartTimeline,
        sourceIn: 0,
        sourceOut: asset.duration,
        colorTag: '#0EA5E9',
        audioRole: 'voiceover',
      }));
      showToast(`Saved Voiceover (${asset.duration.toFixed(1)}s) to ${track.label}!`, 'vip');
    }
  }
}

async function freezeFrameAtPlayhead() {
  const c = getSelectedVideoClip();
  if (!c) { showToast('No visual clip to freeze.', 'error'); return; }
  const dataUrl = canvasEl.toDataURL('image/png');
  const id = uid('frz');
  store.addAsset({
    id,
    name: `Freeze ${fmtSmpte(store.project.ui.playhead)}`,
    url: dataUrl,
    duration: 2.0,
    width: canvasEl.width,
    height: canvasEl.height,
    kind: 'image',
  });
  store.insertClip('video_main', createImageClip({
    assetId: id,
    name: 'Freeze Frame',
    startTime: store.project.ui.playhead,
    duration: 2.0,
  }), 'insert');
  showToast('Inserted 2.0s Freeze Frame at Playhead!', 'vip');
}

async function runAutoCaptionsFromAudio() {
  const audClip = store.project.tracks.filter((t) => t.kind === 'audio').flatMap((t) => t.clips)[0];
  if (!audClip) {
    showToast('Add an Audio / Voiceover clip first to generate captions.', 'error');
    return;
  }
  const asset = store.getAsset(audClip.assetId);
  if (!asset?.url) { showToast('Audio source unavailable.', 'error'); return; }
  showToast('Analyzing speech phrases for Auto Captions…');
  try {
    const blob = await (await fetch(asset.url)).blob();
    const b64 = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = reject;
      fr.readAsDataURL(blob);
    });
    const res = await fetch('../api/audio/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio_b64: b64, script_text: '' }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const caps = data.captions || [];
    for (const cap of caps) {
      store.addClip('text_overlay', createTextClip({
        content: cap.text,
        startTime: audClip.startTime + Number(cap.start || 0),
        duration: Math.max(0.5, Number(cap.end || 1.5) - Number(cap.start || 0)),
        stylePatch: { fontSize: 40, showBg: true, yOffset: 0.30 },
      }), false);
    }
    showToast(`Created ${caps.length} caption clip(s) on T1 (BPM ${data.bpm})!`, 'vip');
  } catch (err) {
    showToast(`Auto Captions error: ${err.message}`, 'error');
  }
}

const maskTool = new MaskTool({
  maskCanvas: maskCanvasEl,
  previewCanvas: canvasEl,
  onStatus: showToast,
});

const stageInteractor = new StageInteractor({
  viewportEl,
  canvasEl,
  boxEl: document.getElementById('stage-selection-box'),
  guideVEl: document.getElementById('guide-v'),
  guideHEl: document.getElementById('guide-h'),
  store,
  isMasking: () => maskTool.enabled,
  isPlaying: () => isPlaying,
  onDeselect: () => syncInspectorUI(),
});
window.addEventListener('resize', () => stageInteractor.sync());

const contextMenus = new ContextMenuController({
  menuEl: document.getElementById('ctx-menu'),
  transPopEl: document.getElementById('trans-popover'),
  hotkeysModalEl: document.getElementById('hotkeys-modal'),
  handlers: {
    onClipAction: (act, clipId) => {
      if (act === 'split') store.splitClipAtPlayhead(clipId);
      else if (act === 'copy') { if (store.copyClip(clipId)) showToast('Copied clip!'); }
      else if (act === 'duplicate') store.duplicateClip(clipId);
      else if (act === 'extract_audio') document.getElementById('btn-extract-audio').click();
      else if (act === 'freeze') freezeFrameAtPlayhead();
      else if (act === 'delete') store.deleteClip(clipId);
    },
    onTransitionChange: (clipId, tr, dur) => {
      store.updateClip(clipId, (c) => {
        c.transitionIn = tr;
        c.transitionDuration = dur;
      }, true);
    },
  },
});

const timelineUI = new TimelineUI({
  store,
  audioMixer,
  headersEl: document.getElementById('tl-headers'),
  rulerEl: document.getElementById('tl-ruler'),
  tracksEl: document.getElementById('tl-tracks'),
  scrollEl: document.getElementById('tl-scroll'),
  playheadEl: document.getElementById('tl-playhead'),
  snapGuideEl: document.getElementById('tl-snap-guide'),
  onSeek: (t) => seekTo(t),
  onContextMenu: (x, y, clip, track) => contextMenus.openClipMenu(x, y, clip, track),
  onTransitionClick: (x, y, clip) => contextMenus.openTransitionPopover(x, y, clip),
  onInlineAddClip: () => document.getElementById('file-input').click(),
  onDropItem: (payload, track, dropTime) => handleDroppedItem(payload, track, dropTime),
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

function switchInspectorTab(tabId) {
  document.querySelectorAll('#dock-tabs .dock-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tabId));
  for (const id of ['clip', 'color', 'beauty', 'ai', 'audio', 'export']) {
    document.getElementById(`tab-${id}`).classList.toggle('hidden', id !== tabId);
  }
  updateCompareUI();
}

document.querySelectorAll('#dock-tabs .dock-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchInspectorTab(tab.dataset.tab));
});

const insertionDock = new InsertionDock({
  railEl: document.getElementById('icon-rail'),
  contentEl: document.getElementById('ins-content'),
  searchEl: document.getElementById('ins-search'),
  titleEl: document.getElementById('ins-title'),
  getSamples: () => samples,
  handlers: {
    onUploadMedia: () => document.getElementById('file-input').click(),
    onUploadAudio: () => document.getElementById('audio-file-input').click(),
    onAddColorClip: () => {
      store.insertClip('video_main', createColorClip({ name: 'Slate Matte', bgColor: '#0f172a', startTime: store.project.ui.playhead, duration: 2.5 }), insertionDock.insertMode === 'overlay' ? 'overwrite' : insertionDock.insertMode);
      showToast('Added Color Matte clip!');
    },
    onFreezeFrame: freezeFrameAtPlayhead,
    onInsertSample: (sample, mode) => insertSample(sample, mode),
    onInsertSharedAsset: (asset, mode) => insertSharedVisualAsset(asset, mode),
    onInsertSharedAudio: async (asset) => {
      try {
        const decoded = await audioMixer.decodeUrl(asset.url, asset.id, asset.name);
        store.addAsset(decoded);
        store.insertClip('audio_main', createAudioClip({ assetId: decoded.id, name: decoded.name, sourceIn: 0, sourceOut: decoded.duration }), 'append');
        showToast(`Added audio "${decoded.name}"!`, 'vip');
      } catch (err) { showToast(`Audio load failed: ${err.message}`, 'error'); }
    },
    onInsertBgm: async (bgmId) => {
      const a = await audioMixer.synthesizeBuiltinBgm(bgmId);
      store.addAsset(a);
      store.insertClip('audio_main', createAudioClip({ assetId: a.id, name: a.name, sourceIn: 0, sourceOut: a.duration, colorTag: a.colorTag }), 'append');
      showToast(`Added BGM "${a.name}"!`, 'vip');
    },
    onInsertSfx: async (sfxId) => {
      const a = await audioMixer.synthesizeBuiltinSfx(sfxId);
      store.addAsset(a);
      const sfxTr = findOrCreateSfxTrack();
      store.insertClip(sfxTr.id, createAudioClip({ assetId: a.id, name: a.name, startTime: store.project.ui.playhead, sourceIn: 0, sourceOut: a.duration, colorTag: a.colorTag, audioRole: 'sfx', fadeIn: 0.02, fadeOut: 0.08 }), 'overwrite');
      showToast(`Inserted SFX "${a.name}" at Playhead!`, 'vip');
    },
    onToggleVoiceover: toggleVoiceoverRecording,
    onAddTrack: (kind) => { const tr = store.addTrack(kind); showToast(`Added ${tr.label}`); },
    onAddText: (content, stylePatch) => {
      store.addClip('text_overlay', createTextClip({ content, startTime: store.project.ui.playhead, duration: 2.5, stylePatch }));
      switchInspectorTab('clip');
    },
    onAutoCaptions: runAutoCaptionsFromAudio,
    onAddSticker: (st) => {
      store.addClip('text_overlay', createStickerClip({ ...st, startTime: store.project.ui.playhead, duration: 2.5 }));
      showToast(`Added ${st.name}!`);
    },
    onAddEffect: (preset) => {
      store.addClip('effect_adj', createEffectClip({ name: preset.name, preset: preset.id, startTime: store.project.ui.playhead, duration: 3.0 }));
      showToast(`Added FX Adjustment "${preset.name}"!`);
    },
    onApplyTransition: (trId, dur) => {
      const c = getSelectedVideoClip();
      if (!c) { showToast('Select a video clip first.', 'error'); return; }
      store.updateClip(c.id, (cl) => { cl.transitionIn = trId; cl.transitionDuration = dur; }, true);
      showToast(`Applied ${trId} transition (${dur.toFixed(1)}s)!`, 'vip');
    },
    onOpenInspectorTab: (tabId) => switchInspectorTab(tabId),
  },
});

function insertSample(sample, mode = 'append', overrideTrackId = null, overrideTime = null) {
  const assetId = `sample_${sample.id}`;
  if (!store.getAsset(assetId)) {
    store.addAsset({ id: assetId, name: sample.title, url: sample.url, sampleUrl: sample.url, duration: sample.duration_sec || 4.0, width: 640, height: 360, kind: 'video' });
  }
  const isOverlay = mode === 'overlay' || (overrideTrackId && overrideTrackId !== 'video_main');
  const trackId = overrideTrackId || (mode === 'overlay' ? findOrCreateOverlayTrack().id : 'video_main');
  const clip = createVideoClip({
    assetId,
    name: sample.title,
    startTime: overrideTime ?? store.project.ui.playhead,
    sourceIn: 0,
    sourceOut: sample.duration_sec || 4.0,
    isOverlay,
    sampleUrl: sample.url,
  });
  if (sample.suggested_lut) clip.color.lut = sample.suggested_lut;
  store.insertClip(trackId, clip, overrideTime !== null ? 'overwrite' : (mode === 'overlay' ? 'overwrite' : mode));
  getOrCreateVideo(assetId, isOverlay ? clip.id : 'main');
  syncCanvasResolution();
  sourceBadgeEl.textContent = `${sample.title} • ${store.getTrack('video_main')?.clips.length || 0} clips`;
}

function insertSharedVisualAsset(asset, mode = 'append', overrideTrackId = null, overrideTime = null) {
  const localId = asset.id;
  store.addAsset({
    id: localId,
    name: asset.name,
    url: asset.url,
    sampleUrl: asset.url,
    duration: asset.metadata?.duration_sec || 3.5,
    width: asset.metadata?.width || 720,
    height: asset.metadata?.height || 1280,
    kind: asset.kind,
  });
  const isOverlay = mode === 'overlay' || (overrideTrackId && overrideTrackId !== 'video_main');
  const trackId = overrideTrackId || (mode === 'overlay' ? findOrCreateOverlayTrack().id : 'video_main');
  const clip = asset.kind === 'image'
    ? createImageClip({ assetId: localId, name: asset.name, startTime: overrideTime ?? store.project.ui.playhead, duration: 3.0, isOverlay })
    : createVideoClip({ assetId: localId, name: asset.name, startTime: overrideTime ?? store.project.ui.playhead, sourceIn: 0, sourceOut: asset.metadata?.duration_sec || 4.0, isOverlay, sampleUrl: asset.url });
  store.insertClip(trackId, clip, overrideTime !== null ? 'overwrite' : (mode === 'overlay' ? 'overwrite' : mode));
  if (asset.kind === 'image') getOrCreateImage(localId);
  else getOrCreateVideo(localId, isOverlay ? clip.id : 'main');
  syncCanvasResolution();
  showToast(`Added "${asset.name}" to Timeline!`, 'vip');
}

async function handleDroppedItem(payload, track, dropTime) {
  if (!payload || !track) return;
  if (payload.type === 'sample_video' && track.kind === 'video') {
    insertSample(payload.sample, track.id === 'video_main' ? 'overwrite' : 'overlay', track.id, dropTime);
  } else if (payload.type === 'shared_asset' && track.kind === 'video') {
    insertSharedVisualAsset(payload.asset, track.id === 'video_main' ? 'overwrite' : 'overlay', track.id, dropTime);
  } else if (payload.type === 'shared_audio' && track.kind === 'audio') {
    const d = await audioMixer.decodeUrl(payload.asset.url, payload.asset.id, payload.asset.name);
    store.addAsset(d);
    store.insertClip(track.id, createAudioClip({ assetId: d.id, name: d.name, startTime: dropTime, sourceOut: d.duration }), 'overwrite');
  } else if (payload.type === 'bgm' && track.kind === 'audio') {
    const a = await audioMixer.synthesizeBuiltinBgm(payload.id);
    store.addAsset(a);
    store.insertClip(track.id, createAudioClip({ assetId: a.id, name: a.name, startTime: dropTime, sourceOut: a.duration, colorTag: a.colorTag }), 'overwrite');
  } else if (payload.type === 'sfx' && track.kind === 'audio') {
    const a = await audioMixer.synthesizeBuiltinSfx(payload.id);
    store.addAsset(a);
    store.insertClip(track.id, createAudioClip({ assetId: a.id, name: a.name, startTime: dropTime, sourceOut: a.duration, colorTag: a.colorTag, audioRole: 'sfx' }), 'overwrite');
  } else if (payload.type === 'text' && track.kind === 'text') {
    store.insertClip(track.id, createTextClip({ content: payload.content, startTime: dropTime, duration: 2.5, stylePatch: payload.stylePatch }), 'overwrite');
  } else if (payload.type === 'sticker' && track.kind === 'text') {
    store.insertClip(track.id, createStickerClip({ ...payload.sticker, startTime: dropTime, duration: 2.5 }), 'overwrite');
  } else if (payload.type === 'effect' && track.kind === 'effect') {
    store.insertClip(track.id, createEffectClip({ name: payload.preset.name, preset: payload.preset.id, startTime: dropTime, duration: 3.0 }), 'overwrite');
  }
}

function updateCompareUI() {
  const eff = holdBefore ? 'before' : viewMode;
  splitLineEl.classList.toggle('hidden', eff !== 'split');
  splitLineEl.style.left = `${(splitX * 100).toFixed(2)}%`;
  tagBeforeEl.classList.toggle('hidden', eff !== 'split');
  tagAfterEl.classList.toggle('hidden', eff !== 'split');
  const clip = getSelectedVideoClip();
  const isColorTab = document.querySelector('#dock-tabs .dock-tab.active')?.dataset.tab === 'color';
  const showOrb = isColorTab && !isPlaying && clip && (clip.color?.spotlight || 0) > 0.02 && eff !== 'before' && !maskTool.enabled;
  spotOrbEl.classList.toggle('hidden', !showOrb);
  if (showOrb) {
    spotOrbEl.style.left = `${((clip.color?.spotX ?? 0.5) * 100).toFixed(1)}%`;
    spotOrbEl.style.top = `${((clip.color?.spotY ?? 0.44) * 100).toFixed(1)}%`;
  }
}

function syncInspectorUI() {
  btnUndo.disabled = !store.canUndo;
  btnRedo.disabled = !store.canRedo;
  saveStatusEl.textContent = store.saveState === 'saving' ? 'Saving…' : 'Saved';
  document.getElementById('chk-ripple').checked = Boolean(store.project.ui.rippleDelete);
  document.getElementById('chk-snap').checked = Boolean(store.project.ui.snapEnabled);
  document.getElementById('out-tl-zoom').textContent = `${store.project.ui.zoomPxPerSec}px`;
  document.getElementById('sl-tl-zoom').value = String(store.project.ui.zoomPxPerSec);
  document.getElementById('top-aspect-select').value = store.project.canvas.aspect || 'original';

  const hasAnyVisual = store.project.tracks.some((t) => (t.kind === 'video' || t.kind === 'text') && t.clips.length > 0);
  emptyHintEl.classList.toggle('hidden', hasAnyVisual);

  const found = store.getSelectedClip();
  const projPane = document.getElementById('project-settings-pane');
  const vidControls = document.getElementById('clip-video-controls');
  const txtControls = document.getElementById('clip-text-controls');
  const titleEl = document.getElementById('selected-clip-title');
  const kindEl = document.getElementById('selected-clip-kind');

  if (!found) {
    titleEl.textContent = 'Project Settings';
    kindEl.textContent = 'PROJ';
    projPane.classList.remove('hidden');
    vidControls.classList.add('hidden');
    txtControls.classList.add('hidden');
    return;
  }
  projPane.classList.add('hidden');
  const { clip, track } = found;
  titleEl.textContent = clip.name;
  kindEl.textContent = track.label.split(' ')[0];

  // Auto-switch Inspector tab when the user selects a different clip kind
  if (clip.id !== lastSelectedClipId) {
    lastSelectedClipId = clip.id;
    const activeTab = document.querySelector('#dock-tabs .dock-tab.active')?.dataset.tab || 'clip';
    if (clip.kind === 'audio' && activeTab !== 'audio') switchInspectorTab('audio');
    else if (clip.kind === 'effect' && activeTab !== 'color') switchInspectorTab('color');
    else if ((clip.kind === 'text' || clip.kind === 'sticker' || clip.kind === 'video' || clip.kind === 'image') && activeTab === 'audio') switchInspectorTab('clip');
  }

  const isText = clip.kind === 'text';
  vidControls.classList.toggle('hidden', isText || clip.kind === 'audio' || clip.kind === 'effect');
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
  } else if (clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'color') {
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
    document.getElementById('select-blend-mode').value = clip.blendMode || 'normal';
    document.getElementById('select-transition').value = clip.transitionIn || 'none';
    document.getElementById('select-clip-anim').value = clip.animIn || 'none';
    document.getElementById('chk-live-cutout').checked = Boolean(clip.cutout?.enabled);

    const c = clip.color || DEFAULT_COLOR;
    const cmap = [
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
    for (const [id, oid, val, fmt] of cmap) {
      document.getElementById(id).value = String(val);
      document.getElementById(oid).textContent = fmt(Number(val));
    }
    document.querySelectorAll('#lut-grid .preset-chip').forEach((b) => b.classList.toggle('active', b.dataset.lut === (c.lut || 'none')));

    const r = clip.retouch || DEFAULT_RETOUCH;
    const rmap = [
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
    for (const [id, oid, val] of rmap) {
      const n = Number(val || 0);
      document.getElementById(id).value = String(n);
      document.getElementById(oid).textContent = `${Math.round(n * 100)}%`;
    }
  } else if (clip.kind === 'audio') {
    document.getElementById('sl-aud-vol').value = String(clip.volume ?? 1);
    document.getElementById('out-aud-vol').textContent = `${Math.round((clip.volume ?? 1) * 100)}%`;
    document.getElementById('sl-aud-fadein').value = String(clip.fadeIn ?? 0.2);
    document.getElementById('out-aud-fadein').textContent = `${Number(clip.fadeIn ?? 0.2).toFixed(2)}s`;
    document.getElementById('sl-aud-fadeout').value = String(clip.fadeOut ?? 0.35);
    document.getElementById('out-aud-fadeout').textContent = `${Number(clip.fadeOut ?? 0.35).toFixed(2)}s`;
  }
  updateCompareUI();
  syncKeyframeButtons();
  stageInteractor.sync();
}

function syncKeyframeButtons() {
  const f = store.getSelectedClip();
  const clip = f?.clip;
  const lt = clip ? Math.max(0, store.project.ui.playhead - clip.startTime) : 0;
  document.querySelectorAll('[data-kf]').forEach((btn) => {
    const prop = btn.dataset.kf;
    const st = clip ? hasKeyframeAt(clip, prop, lt) : 'none';
    btn.classList.toggle('has-kf', st === 'has');
    btn.classList.toggle('exact-kf', st === 'exact');
    btn.innerHTML = st === 'exact' ? '&#9670;' : '&#9671;';
  });
}

store.subscribe((_, reason) => {
  if (reason !== 'playhead') {
    timelineUI.render();
    syncInspectorUI();
  } else {
    timelineUI.updatePlayhead(store.project.ui.playhead);
    syncKeyframeButtons();
  }
});

// Wire Inspector Controls
function bindClipRange(id, outId, setter, fmt) {
  document.getElementById(id).addEventListener('input', (e) => {
    const c = getSelectedVideoClip();
    if (!c) return;
    const val = Number(e.target.value);
    document.getElementById(outId).textContent = fmt(val);
    store.updateClip(c.id, (cl) => setter(cl, val));
  });
}
bindClipRange('sl-clip-speed', 'out-clip-speed', (c, v) => { c.speed = v; c.duration = Number(Math.max(0.2, (c.sourceOut - c.sourceIn) / Math.max(0.25, v)).toFixed(3)); }, (v) => `${v.toFixed(2)}×`);
bindClipRange('sl-clip-opacity', 'out-clip-opacity', (c, v) => { c.opacity = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-scale', 'out-clip-scale', (c, v) => { c.transform.scale = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-rot', 'out-clip-rot', (c, v) => { c.transform.rotation = v; }, (v) => `${Math.round(v)}°`);
bindClipRange('sl-clip-posx', 'out-clip-posx', (c, v) => { c.transform.posX = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-posy', 'out-clip-posy', (c, v) => { c.transform.posY = v; }, (v) => `${Math.round(v * 100)}%`);
bindClipRange('sl-clip-crop', 'out-clip-crop', (c, v) => { c.transform.cropL = v; c.transform.cropR = v; c.transform.cropT = v; c.transform.cropB = v; }, (v) => `${Math.round(v * 100)}%`);

document.getElementById('btn-flip-h').addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.transform.flipH = !cl.transform.flipH; }, true); });
document.getElementById('btn-flip-v').addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.transform.flipV = !cl.transform.flipV; }, true); });
document.getElementById('select-blend-mode').addEventListener('change', (e) => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.blendMode = e.target.value; }, true); });
document.getElementById('select-transition').addEventListener('change', (e) => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.transitionIn = e.target.value; }, true); });
document.getElementById('select-clip-anim').addEventListener('change', (e) => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.animIn = e.target.value; }, true); });
document.getElementById('select-text-font').addEventListener('change', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.fontFamily = e.target.value; }, true); });
document.getElementById('preview-speed-select').addEventListener('change', (e) => { previewSpeed = Number(e.target.value) || 1.0; });
document.getElementById('preview-zoom-select').addEventListener('change', (e) => {
  previewZoom = e.target.value;
  canvasEl.style.transform = previewZoom === 'fit' ? '' : `scale(${Number(previewZoom)})`;
  stageInteractor.sync();
});
document.querySelectorAll('[data-kf]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const f = store.getSelectedClip();
    if (!f?.clip) { showToast('Select a clip first to add keyframes.'); return; }
    const clip = f.clip;
    const prop = btn.dataset.kf;
    const lt = Math.max(0, store.project.ui.playhead - clip.startTime);
    let val = 1;
    if (prop === 'opacity') val = clip.opacity ?? 1;
    else if (prop === 'volume') val = clip.volume ?? 1;
    else val = clip.transform?.[prop] ?? (prop === 'scale' ? 1 : 0);
    store.checkpointUndo();
    const res = toggleClipKeyframe(clip, prop, lt, val);
    store.updateClip(clip.id, () => {}, false);
    showToast(res === 'added' ? `Added ${prop} keyframe @ ${lt.toFixed(2)}s` : `Removed ${prop} keyframe`, 'vip');
  });
});

// Double-click any Inspector slider to reset + Click output value to type exact number
document.querySelectorAll('.control-row').forEach((row) => {
  const sl = row.querySelector('input[type="range"]');
  const out = row.querySelector('output');
  const resetBtn = row.querySelector('.mini-reset');
  if (!sl) return;
  sl.addEventListener('dblclick', () => {
    if (resetBtn) resetBtn.click();
    else { sl.value = sl.defaultValue; sl.dispatchEvent(new Event('input')); }
  });
  if (out) {
    out.addEventListener('click', () => {
      if (row.querySelector('.inline-num-input')) return;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.className = 'inline-num-input';
      inp.step = sl.step || '0.01';
      inp.min = sl.min;
      inp.max = sl.max;
      inp.value = sl.value;
      out.classList.add('hidden');
      out.insertAdjacentElement('afterend', inp);
      inp.focus();
      inp.select();
      const commit = () => {
        const n = Number(inp.value);
        if (Number.isFinite(n)) {
          sl.value = String(Math.max(Number(sl.min), Math.min(Number(sl.max), n)));
          sl.dispatchEvent(new Event('input'));
        }
        inp.remove();
        out.classList.remove('hidden');
      };
      inp.addEventListener('blur', commit);
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') commit();
        if (ev.key === 'Escape') { inp.remove(); out.classList.remove('hidden'); }
      });
    });
  }
});
document.getElementById('input-canvas-bg').addEventListener('input', (e) => store.setCanvasConfig({ bgColor: e.target.value }));
document.querySelectorAll('[data-reset]').forEach((btn) => btn.addEventListener('click', () => {
  const c = getSelectedVideoClip();
  if (!c) return;
  const k = btn.dataset.reset;
  store.updateClip(c.id, (cl) => {
    if (k === 'speed') { cl.speed = 1; cl.duration = Number(Math.max(0.2, cl.sourceOut - cl.sourceIn).toFixed(3)); }
    else if (k === 'opacity') cl.opacity = 1;
    else if (k === 'crop') { cl.transform.cropL = 0; cl.transform.cropR = 0; cl.transform.cropT = 0; cl.transform.cropB = 0; }
    else cl.transform[k] = DEFAULT_TRANSFORM[k];
  }, true);
}));

// Text controls
document.getElementById('input-text-content').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.content = e.target.value; c.name = e.target.value.slice(0, 20) || 'Text'; }); });
document.getElementById('sl-text-size').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.fontSize = Number(e.target.value); }); });
document.getElementById('sl-text-y').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.yOffset = Number(e.target.value); }); });
document.getElementById('input-text-color').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.color = e.target.value; }); });
document.getElementById('chk-text-behind').addEventListener('change', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.behindSubject = e.target.checked; }, true); });
document.getElementById('chk-text-bg').addEventListener('change', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'text') store.updateClip(f.clip.id, (c) => { c.style.showBg = e.target.checked; }, true); });

// Color controls
const cBinds = [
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
for (const [id, oid, k, fmt] of cBinds) {
  document.getElementById(id).addEventListener('input', (e) => {
    const c = getSelectedVideoClip(); if (!c) return;
    const v = Number(e.target.value); document.getElementById(oid).textContent = fmt(v);
    store.updateClip(c.id, (cl) => { cl.color[k] = v; });
    updateCompareUI();
  });
}
document.querySelectorAll('[data-color-reset]').forEach((b) => b.addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.color[b.dataset.colorReset] = DEFAULT_COLOR[b.dataset.colorReset]; }, true); }));
document.querySelectorAll('#lut-grid .preset-chip').forEach((b) => b.addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.color.lut = b.dataset.lut; }, true); }));
document.getElementById('btn-reset').addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) { store.updateClip(c.id, (cl) => { cl.color = { ...DEFAULT_COLOR }; }, true); showToast('Reset Color.'); } });

// Retouch controls
const rBinds = [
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
for (const [id, oid, k] of rBinds) {
  document.getElementById(id).addEventListener('input', (e) => {
    const c = getSelectedVideoClip(); if (!c) return;
    const v = Number(e.target.value); document.getElementById(oid).textContent = `${Math.round(v * 100)}%`;
    store.updateClip(c.id, (cl) => { cl.retouch[k] = v; });
    landmarkTracker.ensureLoaded();
  });
}
document.querySelectorAll('[data-retouch-reset]').forEach((b) => b.addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.retouch[b.dataset.retouchReset] = 0; }, true); }));
document.getElementById('btn-reset-beauty').addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.retouch = { ...DEFAULT_RETOUCH }; }, true); });

// Audio & Extract Audio
document.getElementById('sl-aud-vol').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.volume = Number(e.target.value); }); });
document.getElementById('sl-aud-fadein').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.fadeIn = Number(e.target.value); }); });
document.getElementById('sl-aud-fadeout').addEventListener('input', (e) => { const f = store.getSelectedClip(); if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.fadeOut = Number(e.target.value); }); });
document.getElementById('btn-aud-mute').addEventListener('click', () => { const f = store.getSelectedClip(); if (f?.clip.kind === 'audio') store.updateClip(f.clip.id, (c) => { c.muted = !c.muted; }, true); });
document.getElementById('sl-voice-clean').addEventListener('input', (e) => { const v = Number(e.target.value); document.getElementById('out-voice-clean').textContent = `${Math.round(v * 100)}%`; store.setAudioMaster({ voiceClean: v }); audioMixer.applyMasterParams(store.project.audioMaster); });
document.getElementById('sl-voice-boost').addEventListener('input', (e) => { const v = Number(e.target.value); document.getElementById('out-voice-boost').textContent = `${Math.round(v * 100)}%`; store.setAudioMaster({ voiceBoost: v }); audioMixer.applyMasterParams(store.project.audioMaster); });
document.getElementById('chk-studio-audio').addEventListener('change', (e) => { store.setAudioMaster({ studioReverb: e.target.checked }); audioMixer.applyMasterParams(store.project.audioMaster); });
document.getElementById('btn-extract-audio').addEventListener('click', async () => {
  const c = getSelectedVideoClip(); if (!c || c.kind !== 'video') return;
  try {
    const res = await audioMixer.extractAudioFromVideoAsset(store.getAsset(c.assetId));
    if (!res.hasAudio) { showToast(res.message || 'No audio stream in clip.'); return; }
    store.addAsset(res.asset);
    store.addClip('audio_main', createAudioClip({ assetId: res.asset.id, name: res.asset.name, startTime: c.startTime, sourceOut: res.asset.duration, colorTag: '#10B981' }));
    store.updateClip(c.id, (cl) => { cl.muted = true; }, true);
    showToast('Detached audio onto A1!', 'vip');
  } catch (err) { showToast(`Extract error: ${err.message}`, 'error'); }
});

// AI Masking & Cutout
document.getElementById('chk-mask-active').addEventListener('change', (e) => { maskTool.setEnabled(e.target.checked); if (e.target.checked && isPlaying) togglePlay(); updateCompareUI(); });
document.querySelectorAll('[data-mask-mode]').forEach((b) => b.addEventListener('click', () => { document.querySelectorAll('[data-mask-mode]').forEach((x) => x.classList.remove('active')); b.classList.add('active'); maskTool.setMode(b.dataset.maskMode); }));
document.getElementById('sl-brush-size').addEventListener('input', (e) => { document.getElementById('out-brush-size').textContent = `${e.target.value}px`; maskTool.setBrushSize(Number(e.target.value)); });
document.getElementById('btn-mask-undo').addEventListener('click', () => maskTool.undoStroke());
document.getElementById('btn-mask-clear').addEventListener('click', () => maskTool.clear());
document.getElementById('btn-run-inpaint').addEventListener('click', async () => {
  const clip = getSelectedVideoClip(); if (!clip || clip.kind !== 'video') { showToast('Select a video clip first.', 'error'); return; }
  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = 'AI Tracking & Erasing Object…';
  try {
    const job = await maskTool.runVideoInpaint({
      asset: store.getAsset(clip.assetId), clip,
      maskTimeSec: Math.max(clip.sourceIn, clip.sourceIn + (store.project.ui.playhead - clip.startTime) * (clip.speed || 1)),
      onProgress: (p, m) => { exportProgressFillEl.style.width = `${p}%`; exportProgressTextEl.textContent = `${p}% • ${m}`; },
    });
    store.replaceClipAsset(clip.id, { name: `${clip.name} (Cleaned)`, url: job.output_url, sampleUrl: job.output_url, duration: job.result?.duration_sec || clip.duration, width: job.result?.width || 640, height: job.result?.height || 360, kind: 'video' }, 'AI Erase');
    maskTool.clear(); document.getElementById('chk-mask-active').checked = false; maskTool.setEnabled(false);
    showToast('Object removed across clip!', 'vip');
  } catch (err) { showToast(`Erase error: ${err.message}`, 'error'); } finally { exportOverlayEl.classList.add('hidden'); }
});
document.getElementById('chk-live-cutout').addEventListener('change', (e) => { const c = getSelectedVideoClip(); if (c) { store.updateClip(c.id, (cl) => { cl.cutout.enabled = e.target.checked; }, true); if (e.target.checked) landmarkTracker.ensureLoaded(); } });
document.getElementById('select-cutout-bg').addEventListener('change', (e) => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.cutout.mode = e.target.value; }, true); });
document.getElementById('input-cutout-color').addEventListener('input', (e) => { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.cutout.bgColor = e.target.value; }); });
document.getElementById('btn-run-cutout').addEventListener('click', async () => {
  const clip = getSelectedVideoClip(); if (!clip || clip.kind !== 'video') return;
  exportOverlayEl.classList.remove('hidden'); exportOverlayTitleEl.textContent = 'Baking Cutout MP4…';
  try {
    const job = await maskTool.runVideoCutout({
      asset: store.getAsset(clip.assetId), clip,
      bgMode: document.getElementById('select-cutout-bg').value, bgColor: document.getElementById('input-cutout-color').value,
      onProgress: (p, m) => { exportProgressFillEl.style.width = `${p}%`; exportProgressTextEl.textContent = `${p}% • ${m}`; },
    });
    store.replaceClipAsset(clip.id, { name: `${clip.name} (Cutout)`, url: job.output_url, sampleUrl: job.output_url, duration: job.result?.duration_sec || clip.duration, width: job.result?.width || 640, height: job.result?.height || 360, kind: 'video' }, 'AI Cutout');
    showToast('Cutout MP4 baked!', 'vip');
  } catch (err) { showToast(`Cutout error: ${err.message}`, 'error'); } finally { exportOverlayEl.classList.add('hidden'); }
});

// Top Bar, Transport, Timeline Toolbar, Magic Buttons
titleInputEl.addEventListener('change', () => store.setProjectTitle(titleInputEl.value));
document.getElementById('top-aspect-select').addEventListener('change', (e) => { store.setCanvasConfig({ aspect: e.target.value }); syncCanvasResolution(); });
document.getElementById('btn-hotkeys').addEventListener('click', () => contextMenus.toggleHotkeysModal(true));
document.getElementById('close-hotkeys').addEventListener('click', () => contextMenus.toggleHotkeysModal(false));
document.getElementById('btn-open-export').addEventListener('click', () => switchInspectorTab('export'));
document.getElementById('btn-fullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) viewportEl.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
});
btnPlay.addEventListener('click', togglePlay);
document.getElementById('btn-step-back').addEventListener('click', () => { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead - 1 / 30); });
document.getElementById('btn-step-fwd').addEventListener('click', () => { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead + 1 / 30); });
btnLoop.addEventListener('click', () => { store.project.ui.loop = !store.project.ui.loop; btnLoop.classList.toggle('active', store.project.ui.loop); });
btnUndo.addEventListener('click', () => store.undo());
btnRedo.addEventListener('click', () => store.redo());

document.getElementById('btn-tool-select').addEventListener('click', (e) => {
  const next = store.project.ui.toolMode === 'split' ? 'select' : 'split';
  store.setToolMode(next);
  e.currentTarget.classList.toggle('active', next === 'select');
  e.currentTarget.textContent = next === 'select' ? 'Select (V)' : 'Razor (B)';
});
document.getElementById('btn-tl-split').addEventListener('click', () => { if (!store.splitClipAtPlayhead()) showToast('Move playhead inside a clip to split.'); });
document.getElementById('btn-tl-dup').addEventListener('click', () => { const id = store.project.ui.selectedClipId; if (id) store.duplicateClip(id); });
document.getElementById('btn-tl-left').addEventListener('click', () => { const id = store.project.ui.selectedClipId; if (id) store.reorderClip(id, -1); });
document.getElementById('btn-tl-right').addEventListener('click', () => { const id = store.project.ui.selectedClipId; if (id) store.reorderClip(id, 1); });
document.getElementById('btn-tl-delete').addEventListener('click', () => { const id = store.project.ui.selectedClipId; if (id) store.deleteClip(id); });
document.getElementById('chk-ripple').addEventListener('change', (e) => store.setRippleDelete(e.target.checked));
document.getElementById('chk-snap').addEventListener('change', (e) => store.setSnapEnabled(e.target.checked));
document.getElementById('btn-add-marker').addEventListener('click', () => { store.addMarker(); showToast('Added Timeline Marker!'); });
btnRecVo.addEventListener('click', toggleVoiceoverRecording);
document.getElementById('btn-tl-fit').addEventListener('click', () => timelineUI.fitToScreen());
document.getElementById('sl-tl-zoom').addEventListener('input', (e) => store.setZoom(Number(e.target.value)));

// Magic Toolbar Buttons
document.getElementById('btn-magic-sharpen').addEventListener('click', (e) => {
  const c = getSelectedVideoClip(); if (!c) return;
  const on = (c.color.ocrCrisp || 0) < 0.5;
  store.updateClip(c.id, (cl) => { cl.color.ocrCrisp = on ? 0.85 : 0.1; cl.color.clarity = on ? 0.55 : 0.22; }, true);
  e.currentTarget.classList.toggle('active', on);
  showToast(on ? '✦ HD Sharpen ON!' : 'HD Sharpen reset', on ? 'vip' : 'info');
});
document.getElementById('btn-magic-beauty').addEventListener('click', (e) => {
  const c = getSelectedVideoClip(); if (!c) return;
  const on = (c.retouch.skinSmooth || 0) < 0.3;
  store.updateClip(c.id, (cl) => { cl.retouch.skinSmooth = on ? 0.62 : 0; cl.retouch.skinBrighten = on ? 0.28 : 0; cl.retouch.rosyBlush = on ? 0.48 : 0; cl.retouch.slimFace = on ? 0.26 : 0; }, true);
  landmarkTracker.ensureLoaded(); e.currentTarget.classList.toggle('active', on);
  showToast(on ? '✿ Beauty & Sculpt ON!' : 'Beauty OFF', on ? 'vip' : 'info');
});
document.getElementById('btn-magic-auto').addEventListener('click', () => {
  const c = getSelectedVideoClip(); if (!c) return;
  const p = VIRAL_PRESETS.find((x) => x.id === 'teal_orange') || VIRAL_PRESETS[0];
  store.updateClip(c.id, (cl) => { Object.assign(cl.color, p.video); cl.retouch.skinSmooth = Math.max(cl.retouch.skinSmooth, 0.25); }, true);
  showToast('★ Auto Cinema Grade applied!', 'vip');
});

// View modes & Split/Spotlight drag
document.querySelectorAll('#view-mode-group .seg-btn').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#view-mode-group .seg-btn').forEach((x) => x.classList.remove('active'));
  b.classList.add('active'); viewMode = b.dataset.mode; updateCompareUI();
}));
const btnHold = document.getElementById('btn-hold-compare');
btnHold.addEventListener('pointerdown', () => { holdBefore = true; btnHold.classList.add('active'); updateCompareUI(); });
window.addEventListener('pointerup', () => { if (holdBefore) { holdBefore = false; btnHold.classList.remove('active'); updateCompareUI(); } });

let dragObj = null;
splitLineEl.addEventListener('pointerdown', (e) => { dragObj = 'split'; splitLineEl.setPointerCapture(e.pointerId); });
spotOrbEl.addEventListener('pointerdown', (e) => { dragObj = 'orb'; spotOrbEl.setPointerCapture(e.pointerId); });
window.addEventListener('pointermove', (e) => {
  if (!dragObj) return;
  const rect = viewportEl.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  if (dragObj === 'split') splitX = Math.max(0.05, Math.min(0.95, x));
  else if (dragObj === 'orb') { const c = getSelectedVideoClip(); if (c) store.updateClip(c.id, (cl) => { cl.color.spotX = x; cl.color.spotY = y; }); }
  updateCompareUI();
});
window.addEventListener('pointerup', () => { dragObj = null; });

// Uploads & Project JSON
document.getElementById('file-input').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    const id = uid('med');
    const url = URL.createObjectURL(file);
    if (file.type.startsWith('image/')) {
      store.addAsset({ id, name: file.name, url, duration: 3.0, kind: 'image' });
      store.insertClip('video_main', createImageClip({ assetId: id, name: file.name, duration: 3.0 }), 'append');
      getOrCreateImage(id);
    } else if (file.type.startsWith('video/')) {
      store.addAsset({ id, name: file.name, url, file, duration: 4.0, kind: 'video' });
      const clip = createVideoClip({ assetId: id, name: file.name, sourceOut: 4.0 });
      store.insertClip('video_main', clip, 'append');
      const v = getOrCreateVideo(id, 'main');
      v?.addEventListener('loadedmetadata', () => {
        const dur = Number((v.duration || 4.0).toFixed(3));
        store.updateClip(clip.id, (c) => { c.sourceOut = dur; c.duration = Number((dur / Math.max(0.25, c.speed || 1)).toFixed(3)); });
      }, { once: true });
    }
  }
  if (files.length) showToast(`Imported ${files.length} file(s)!`, 'vip');
  e.target.value = '';
});
document.getElementById('audio-file-input').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const a = await audioMixer.decodeFile(f, uid('aud_a'));
    store.addAsset(a);
    store.insertClip('audio_main', createAudioClip({ assetId: a.id, name: f.name, sourceOut: a.duration }), 'append');
    showToast(`Added "${f.name}" to Audio Track!`, 'vip');
  } catch (err) { showToast(`Audio error: ${err.message}`, 'error'); }
});
document.getElementById('btn-save-project').addEventListener('click', () => {
  const blob = new Blob([store.toJSON()], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${store.project.title.toLowerCase().replace(/\s+/g, '-')}.lumina.json`; a.click();
  showToast('Saved Project JSON!', 'vip');
});
document.getElementById('btn-load-project').addEventListener('click', () => document.getElementById('project-file-input').click());
document.getElementById('project-file-input').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try { store.loadJSON(await f.text()); titleInputEl.value = store.project.title; showToast('Loaded Project JSON!', 'vip'); }
  catch (err) { showToast(`Invalid JSON: ${err.message}`, 'error'); }
});

// Exports & Snapshot
document.getElementById('btn-grab-frame').addEventListener('click', async () => {
  try {
    const snap = await exportFrameSnapshot({ compositorSourceCanvas: canvasEl, frameStyle: store.project.canvas.frameStyle, format: 'png' });
    showToast(`Saved ${snap.filename}!`, 'vip');
  } catch (err) { showToast(`Snapshot failed: ${err.message}`, 'error'); }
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
  exportOverlayEl.classList.remove('hidden');
  exportOverlayTitleEl.textContent = isVip ? `Mastering VIP ${targetRes.toUpperCase()}…` : 'Exporting Free HD…';
  try {
    const res = await exportMultiTrackTimeline({
      store, audioMixer,
      getVideoForAsset: async (aid, slot) => getOrCreateVideo(aid, slot),
      landmarkTracker, isVip, vipToken: checkout.token || '',
      targetRes: isVip ? targetRes : (targetRes === '4k' ? '1080p' : targetRes),
      fps: isVip ? fps : Math.min(30, fps),
      bitrateMbps: Number(document.getElementById('select-export-bitrate').value) || 10,
      videoFormat: document.getElementById('select-video-format').value,
      frameStyle: store.project.canvas.frameStyle,
      signal: exportAbort.signal,
      onProgress: (p, txt) => { exportProgressFillEl.style.width = `${Math.round(p * 100)}%`; exportProgressTextEl.textContent = txt; },
    });
    showToast(`Exported ${res.filename} (${res.engine})!`, isVip ? 'vip' : 'info');
  } catch (err) { showToast(`Export failed: ${err.message}`, 'error'); } finally { exportOverlayEl.classList.add('hidden'); exportAbort = null; }
}
document.getElementById('btn-export-free').addEventListener('click', () => runExport(false));
document.getElementById('btn-export-vip').addEventListener('click', () => runExport(true));
document.getElementById('btn-cancel-export').addEventListener('click', () => exportAbort?.abort());

// Pro Hotkeys
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 's' || e.key === 'S' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b')) { e.preventDefault(); store.splitClipAtPlayhead(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); const id = store.project.ui.selectedClipId; if (id) store.deleteClip(id); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); store.undo(); }
  else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); store.redo(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { const id = store.project.ui.selectedClipId; if (id && store.copyClip(id)) showToast('Copied clip'); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') { if (store.pasteClipAtPlayhead()) showToast('Pasted clip at Playhead'); }
  else if (e.key === 'ArrowLeft' || e.key === ',') { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead - 1 / 30); }
  else if (e.key === 'ArrowRight' || e.key === '.') { if (isPlaying) togglePlay(); seekTo(store.project.ui.playhead + 1 / 30); }
  else if (e.key === 'm' || e.key === 'M') { store.addMarker(); showToast('Added Marker'); }
  else if (e.key === '+' || e.key === '=') store.setZoom(store.project.ui.zoomPxPerSec + 16);
  else if (e.key === '-') store.setZoom(store.project.ui.zoomPxPerSec - 16);
  else if (e.key === '?') contextMenus.toggleHotkeysModal();
});

function initPresetsAndAspectUI() {
  const pg = document.getElementById('viral-preset-grid'); pg.innerHTML = '';
  for (const p of VIRAL_PRESETS) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'viral-chip';
    b.innerHTML = `<span class="viral-swatch" style="background:${p.swatch}"></span><span class="viral-chip-meta"><strong>${p.name}</strong><span>${p.tag}</span></span>`;
    b.addEventListener('click', () => { const c = getSelectedVideoClip(); if (c) { store.updateClip(c.id, (cl) => Object.assign(cl.color, p.video), true); showToast(`Applied ${p.name}`); } });
    pg.appendChild(b);
  }
  const ag = document.getElementById('aspect-grid'); ag.innerHTML = '';
  for (const t of SOCIAL_TEMPLATES) {
    const b = document.createElement('button'); b.type = 'button'; b.className = `preset-chip ${t.id === store.project.canvas.aspect ? 'active' : ''}`;
    b.dataset.aspect = t.id; b.innerHTML = `<span>${t.short}</span><span class="mono" style="font-size:9px;color:var(--text-muted)">${t.platform}</span>`;
    b.addEventListener('click', () => { store.setCanvasConfig({ aspect: t.id }); ag.querySelectorAll('.preset-chip').forEach((x) => x.classList.toggle('active', x.dataset.aspect === t.id)); syncCanvasResolution(); });
    ag.appendChild(b);
  }
  const fs = document.getElementById('select-frame-style');
  fs.innerHTML = SOCIAL_FRAMES.map((f) => `<option value="${f.id}">${f.name}</option>`).join('');
  fs.addEventListener('change', () => store.setCanvasConfig({ frameStyle: fs.value }));
  document.getElementById('select-export-res').addEventListener('change', updateMpReadout);
}

// 60fps Main Render Loop
function tick(now) {
  const dt = Math.min(0.05, (now - lastWallTs) / 1000);
  lastWallTs = now;
  const totalDur = store.getTotalDuration();

  if (isPlaying) {
    let nextT = store.project.ui.playhead + dt * previewSpeed;
    if (nextT >= totalDur && !isRecordingVo) {
      if (store.project.ui.loop) { nextT = 0; audioMixer.schedulePlayback(store.project, 0); }
      else { nextT = totalDur; togglePlay(); }
    }
    store.setPlayhead(nextT);
  }

  const t = store.project.ui.playhead;
  const active = store.getActiveClipsAt(t);
  let mainSource = null; let mainSrcW = 640; let mainSrcH = 360;

  if (active.mainClip) {
    if (active.mainClip.kind === 'image') {
      const img = getOrCreateImage(active.mainClip.assetId);
      if (img && img.complete && img.naturalWidth > 0) {
        mainSource = img; mainSrcW = img.naturalWidth; mainSrcH = img.naturalHeight;
      }
    } else if (active.mainClip.kind === 'video') {
      const vid = getOrCreateVideo(active.mainClip.assetId, 'main');
      if (vid) {
        const targetSrc = Math.max(0, active.mainClip.sourceIn + (t - active.mainClip.startTime) * (active.mainClip.speed || 1));
        if (Math.abs((vid.currentTime || 0) - targetSrc) > (isPlaying ? 0.14 : 0.04)) { try { vid.currentTime = targetSrc; } catch { /* ignore */ } }
        vid.muted = Boolean(active.mainClip.muted);
        vid.playbackRate = Math.max(0.25, Math.min(4.0, Number(active.mainClip.speed || 1)));
        if (isPlaying && vid.paused) vid.play().catch(() => {});
        if (!isPlaying && !vid.paused) vid.pause();
        if (vid.readyState >= 2) { mainSource = vid; mainSrcW = vid.videoWidth || 640; mainSrcH = vid.videoHeight || 360; }
      }
    }
  }

  let anchors = landmarkTracker.getAnchors();
  let segMask = null;
  if (mainSource && active.mainClip && active.mainClip.kind !== 'color') {
    const r = active.mainClip.retouch || {};
    const needFace = Boolean(r.slimFace || r.vLineChin || r.enlargeEyes || r.slimNose || r.rosyBlush || r.lipTint || r.teethWhiten);
    const needPose = Boolean(r.longLegs || r.slimWaist || r.narrowShoulders);
    const needSeg = Boolean(active.mainClip.cutout?.enabled);
    if (needFace || needPose || needSeg) {
      anchors = landmarkTracker.detect(mainSource, now, { needFace, needPose, needSeg });
      if (needSeg) segMask = landmarkTracker.getMaskCanvas();
      aiBadgeEl.textContent = landmarkTracker.status === 'ready' ? (anchors.detected ? 'AI Tracked ●' : 'AI Ready ○') : 'Smart Fallback';
      aiBadgeEl.classList.toggle('active', landmarkTracker.status === 'ready' && anchors.detected);
    }
  }

  const overlayEntries = [];
  for (const ov of active.overlayClips) {
    if (ov.kind === 'image') {
      const im = getOrCreateImage(ov.assetId);
      if (im && im.complete && im.naturalWidth > 0) overlayEntries.push({ clip: ov, source: im });
    } else if (ov.kind === 'video') {
      const ovVid = getOrCreateVideo(ov.assetId, ov.id);
      if (ovVid && ovVid.readyState >= 2) {
        const ovT = Math.max(0, ov.sourceIn + (t - ov.startTime) * (ov.speed || 1));
        if (Math.abs((ovVid.currentTime || 0) - ovT) > 0.14) { try { ovVid.currentTime = ovT; } catch { /* ignore */ } }
        overlayEntries.push({ clip: ov, source: ovVid });
      }
    }
  }

  compositor.compose({
    mainSource, mainClip: active.mainClip, mainSrcW, mainSrcH,
    overlayEntries, effectClips: active.effectClips, textClips: active.textClips, stickerClips: active.stickerClips,
    aspect: store.project.canvas.aspect || 'original',
    canvasBgColor: store.project.canvas.bgColor || '#090A0D',
    anchors, segMaskCanvas: segMask, timelineTime: t, totalDuration: totalDur,
    viewMode: holdBefore ? 'before' : viewMode, splitX,
  });

  timecodeEl.textContent = `${fmtSmpte(t)} / ${fmtSmpte(totalDur)}`;
  requestAnimationFrame(tick);
}

function newBlankProject() {
  if (isPlaying) togglePlay();
  audioMixer.stopAllScheduled();
  pauseAllVideos();
  store.resetProject('Untitled Pro Edit');
  lastSelectedClipId = null;
  titleInputEl.value = store.project.title;
  cleanupUnusedObjectUrls();
  sourceBadgeEl.textContent = 'Blank Project';
  timelineUI.render();
  syncInspectorUI();
  showToast('Started a clean blank project.');
}

async function loadFlagshipDemoProject() {
  if (isPlaying) togglePlay();
  audioMixer.stopAllScheduled();
  pauseAllVideos();
  if (!samples.length) {
    showToast('No demo clips available.', 'error');
    return;
  }
  store.resetProject('Lumina Flagship Reel (16s)');
  lastSelectedClipId = null;
  titleInputEl.value = store.project.title;
  cleanupUnusedObjectUrls();

  // 4 sequential video scenes (~16s total) with seam transitions & distinct LUT grades
  const s0 = samples[0];
  const s1 = samples[1] || s0;
  const s2 = samples[2] || s0;
  const seq = [
    { sample: s0, name: 'Scene 1 · Neon Intro', dur: 4.0, trans: 'none', lut: 'cyber_neon' },
    { sample: s1, name: 'Scene 2 · Golden Walk', dur: 4.0, trans: 'crossfade', lut: 'golden_vlog' },
    { sample: s2, name: 'Scene 3 · Studio Talk', dur: 4.0, trans: 'zoom', lut: 'kodak_2383' },
    { sample: s0, name: 'Scene 4 · Night Outro', dur: 4.0, trans: 'wipe', lut: 'cyber_neon' },
  ];
  let cursor = 0;
  let firstClipId = null;
  for (const item of seq) {
    const assetId = `sample_${item.sample.id}`;
    if (!store.getAsset(assetId)) {
      store.addAsset({
        id: assetId,
        name: item.sample.title,
        url: item.sample.url,
        sampleUrl: item.sample.url,
        duration: item.sample.duration_sec || 4.0,
        width: 640,
        height: 360,
        kind: 'video',
      });
    }
    const cl = createVideoClip({
      assetId,
      name: item.name,
      startTime: cursor,
      sourceIn: 0,
      sourceOut: item.dur,
      sampleUrl: item.sample.url,
    });
    cl.transitionIn = item.trans;
    cl.transitionDuration = 0.55;
    cl.color.lut = item.lut;
    store.addClip('video_main', cl, false);
    if (!firstClipId) firstClipId = cl.id;
    getOrCreateVideo(assetId, 'main');
    extractVideoFilmstrip(store.getAsset(assetId));
    cursor += item.dur;
  }

  // FX Adjustment Clip spanning scenes 2–3
  store.addClip('effect_adj', createEffectClip({
    name: 'Cinema Halation Grade',
    preset: 'teal_orange',
    startTime: 4.0,
    duration: 8.0,
    colorDelta: { halation: 0.35, contrast: 0.14, warmth: 0.12 },
  }), false);

  // Animated Hero Title + 4 synced captions + PRO badge sticker
  store.addClip('text_overlay', createTextClip({
    content: 'LUMINA STUDIO PRO',
    startTime: 0.25,
    duration: 3.2,
    stylePatch: { fontSize: 54, showBg: true, yOffset: -0.05, animIn: 'pop' },
  }), false);
  const captions = [
    { start: 4.1, dur: 3.4, text: '3D Relight & Color Grade' },
    { start: 8.1, dur: 3.4, text: 'Meitu Face & AI Erase' },
    { start: 12.1, dur: 2.0, text: 'Multi-Track Audio + SFX' },
    { start: 14.2, dur: 1.7, text: 'Export 4K • Zero Watermark' },
  ];
  for (const cap of captions) {
    store.addClip('text_overlay', createTextClip({
      content: cap.text,
      startTime: cap.start,
      duration: cap.dur,
      stylePatch: { fontSize: 38, showBg: true, yOffset: 0.30 },
    }), false);
  }

  // 2 Real Audio Tracks: A1 BGM (Lo-Fi Velvet Drift chained across 16s with fades) + A2 SFX hits on transitions
  try {
    const bgm = await audioMixer.synthesizeBuiltinBgm('bgm_lofi');
    store.addAsset(bgm);
    store.addClip('audio_main', createAudioClip({
      assetId: bgm.id, name: `${bgm.name} (A)`, startTime: 0, sourceIn: 0, sourceOut: Math.min(8.0, bgm.duration),
      volume: 0.70, fadeIn: 0.6, fadeOut: 0.15, colorTag: '#14B8A6', audioRole: 'music',
    }), false);
    store.addClip('audio_main', createAudioClip({
      assetId: bgm.id, name: `${bgm.name} (B)`, startTime: 8.0, sourceIn: 0, sourceOut: Math.min(8.0, bgm.duration),
      volume: 0.66, fadeIn: 0.15, fadeOut: 1.2, colorTag: '#14B8A6', audioRole: 'music',
    }), false);

    const sfxSpecs = [
      { id: 'sfx_whoosh', t: 3.75 },
      { id: 'sfx_boom', t: 7.75 },
      { id: 'sfx_pop', t: 11.82 },
    ];
    const sfxTr = findOrCreateSfxTrack();
    for (const sp of sfxSpecs) {
      const sfxA = await audioMixer.synthesizeBuiltinSfx(sp.id);
      store.addAsset(sfxA);
      store.addClip(sfxTr.id, createAudioClip({
        assetId: sfxA.id, name: sfxA.name, startTime: sp.t, sourceIn: 0, sourceOut: sfxA.duration,
        volume: 0.88, fadeIn: 0.02, fadeOut: 0.08, colorTag: sfxA.colorTag || '#0EA5E9', audioRole: 'sfx',
      }), false);
    }
  } catch (err) {
    console.warn('[Demo audio synth skipped]', err);
  }

  store.project.markers = [
    { id: uid('mk'), time: 4.0, label: 'S2' },
    { id: uid('mk'), time: 8.0, label: 'S3' },
    { id: uid('mk'), time: 12.0, label: 'OUT' },
  ];
  store.setPlayhead(0);
  if (firstClipId) store.selectClip(firstClipId);
  syncCanvasResolution();
  timelineUI.fitToScreen();
  timelineUI.render();
  syncInspectorUI();
  sourceBadgeEl.textContent = 'Flagship Demo • 16.0s • 6 Tracks';
  showToast('Loaded 16s Flagship Multi-Track Demo! Press Play (Space).', 'vip');
}

document.getElementById('btn-load-demo')?.addEventListener('click', loadFlagshipDemoProject);
document.getElementById('btn-new-blank')?.addEventListener('click', newBlankProject);

// Boot
async function boot() {
  initI18n();
  initLayoutResizers({
    shellEl: document.getElementById('app-shell'),
    leftSplitterEl: document.getElementById('splitter-left'),
    rightSplitterEl: document.getElementById('splitter-right'),
    bottomSplitterEl: document.getElementById('splitter-bottom'),
  });
  initPresetsAndAspectUI();
  checkout.verifyStoredPass();

  try {
    const res = await fetch('../api/video/samples');
    if (res.ok) samples = (await res.json()).samples || [];
  } catch { /* fallback */ }
  if (!samples.length) {
    try {
      const res = await fetch('./samples/manifest.json');
      if (res.ok) samples = (await res.json()).samples || [];
    } catch { /* ignore */ }
  }

  // Handle ?import_remix= from Layer Deconstructor / My Vault
  const importRemixId = new URLSearchParams(window.location.search).get('import_remix');
  const importJobId = new URLSearchParams(window.location.search).get('import_job');
  if (importRemixId) {
    let remix = null;
    if (importRemixId !== 'local') {
      try {
        const rr = await fetch(`../api/deconstruct/remix-handoff/${encodeURIComponent(importRemixId)}`);
        if (rr.ok) remix = (await rr.json()).payload || null;
      } catch { /* fallback to localStorage */ }
    }
    if (!remix) {
      try { remix = JSON.parse(localStorage.getItem('lumina_remix_handoff') || 'null'); } catch { remix = null; }
    }
    if (remix && Array.isArray(remix.scenes) && remix.scenes.length) {
      store.resetProject(remix.title || 'Remixed Video');
      titleInputEl.value = store.project.title;
      const preset = remix.color_preset || null;
      let cursor = 0;
      let firstId = null;
      for (const sc of remix.scenes) {
        const aid = sc.asset_id || uid('rmx_sc');
        const dur = Math.max(0.5, Number(sc.duration_sec || 3.0));
        if (sc.url && !store.getAsset(aid)) {
          store.addAsset({ id: aid, name: sc.label || 'Scene', url: sc.url, sampleUrl: sc.url, duration: dur, width: 640, height: 360, kind: sc.kind === 'image' ? 'image' : 'video' });
        }
        const cl = sc.kind === 'image'
          ? createImageClip({ assetId: aid, name: sc.label || 'Remixed Image', startTime: cursor, duration: dur })
          : createVideoClip({ assetId: aid, name: sc.label || 'Remixed Scene', startTime: cursor, sourceIn: 0, sourceOut: dur, sampleUrl: sc.url });
        cl.transitionIn = sc.transition || (cursor > 0 ? 'crossfade' : 'none');
        cl.transitionDuration = 0.45;
        if (preset) {
          if (preset.lut) cl.color.lut = preset.lut;
          if (typeof preset.shadowLift === 'number') cl.color.shadowLift = preset.shadowLift;
          if (typeof preset.contrast === 'number') cl.color.contrast = preset.contrast;
          if (typeof preset.saturation === 'number') cl.color.saturation = preset.saturation;
          if (typeof preset.warmth === 'number') cl.color.warmth = preset.warmth;
          if (typeof preset.exposure === 'number') cl.color.exposure = preset.exposure;
        }
        store.addClip('video_main', cl, false);
        if (!firstId) firstId = cl.id;
        if (sc.kind === 'image') getOrCreateImage(aid);
        else { getOrCreateVideo(aid, 'main'); extractVideoFilmstrip(store.getAsset(aid)); }
        cursor += dur;
      }

      // Load each active separated audio stem onto its own track
      const stems = Array.isArray(remix.stems) ? remix.stems : [];
      for (let si = 0; si < stems.length; si++) {
        const st = stems[si];
        if (!st.url) continue;
        try {
          const dec = await audioMixer.decodeUrl(st.url, st.asset_id || uid('stem'), st.label || `Stem ${si + 1}`);
          store.addAsset(dec);
          const trId = si === 0 ? 'audio_main' : (si === 1 ? findOrCreateSfxTrack().id : store.addTrack('audio').id);
          store.addClip(trId, createAudioClip({
            assetId: dec.id, name: st.label || dec.name, startTime: 0, sourceOut: dec.duration,
            volume: Number(st.volume ?? 0.85), colorTag: st.color || '#14B8A6', audioRole: st.role || 'music',
          }), false);
        } catch { /* skip unreadable stem */ }
      }

      // Add synced captions + beat markers
      for (const cap of (remix.captions || [])) {
        store.addClip('text_overlay', createTextClip({
          content: String(cap.text || ''), startTime: Number(cap.start || 0),
          duration: Math.max(0.5, Number(cap.end || 1.5) - Number(cap.start || 0)),
          stylePatch: { fontSize: 38, showBg: true, yOffset: 0.30 },
        }), false);
      }
      store.project.markers = (remix.beats_sec || []).slice(0, 20).map((bt, bi) => ({ id: uid('bt'), time: Number(bt), label: `B${bi + 1}` }));
      if (firstId) store.selectClip(firstId);
      syncCanvasResolution();
      timelineUI.fitToScreen();
      sourceBadgeEl.textContent = `Remixed • ${remix.scenes.length} Scenes • ${stems.length} Stems`;
      showToast(`Loaded Remixed Multi-Layer Project (${remix.scenes.length} scenes + ${stems.length} stems)!`, 'vip');
    } else if (samples.length) {
      await loadFlagshipDemoProject();
    }
  } else if (importJobId) {
    try {
      const jr = await fetch(`../api/jobs/${encodeURIComponent(importJobId)}`);
      if (jr.ok) {
        const jd = await jr.json();
        const handoff = jd?.result?.timeline_handoff;
        if (handoff?.video_asset_id) {
          const vAsset = (await (await fetch(`../api/assets/${encodeURIComponent(handoff.video_asset_id)}`)).json()).asset;
          if (vAsset) insertSharedVisualAsset(vAsset, 'append', 'video_main', 0);
          if (handoff.audio_asset_id) {
            const aAsset = (await (await fetch(`../api/assets/${encodeURIComponent(handoff.audio_asset_id)}`)).json()).asset;
            if (aAsset) {
              const dec = await audioMixer.decodeUrl(aAsset.url, aAsset.id, aAsset.name);
              store.addAsset(dec);
              store.addClip('audio_main', createAudioClip({ assetId: dec.id, name: dec.name, startTime: 0, sourceOut: dec.duration, colorTag: '#14B8A6' }));
            }
          }
          for (const cap of handoff.captions || []) {
            store.addClip('text_overlay', createTextClip({ content: String(cap.text || ''), startTime: Number(cap.start || 0), duration: Math.max(0.5, Number(cap.end || 1.5) - Number(cap.start || 0)) }));
          }
          showToast('Imported AI Video + Audio + Captions!', 'vip');
        }
      }
    } catch (err) { showToast(`Import error: ${err.message}`, 'error'); }
  } else if (samples.length) {
    await loadFlagshipDemoProject();
  }

  insertionDock.refreshSharedAssets();
  timelineUI.render();
  syncInspectorUI();
  requestAnimationFrame(tick);
}

boot();
