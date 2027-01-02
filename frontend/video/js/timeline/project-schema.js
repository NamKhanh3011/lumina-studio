/**
 * Lumina Studio Pro NLE — Non-Destructive TimelineProjectSchema (v3.0.0)
 * Supports dynamic multi-tracks (V1..Vn, A1..An, FX, T1/Stickers),
 * image/color/sticker/shape/freeze-frame clips, markers, keyframes, and blend modes.
 */

export const SCHEMA_VERSION = '3.0.0';

export const TRACK_DEFS = [
  { id: 'video_main', label: 'V1 Main', kind: 'video', role: 'main' },
  { id: 'video_overlay', label: 'V2 PIP', kind: 'video', role: 'overlay' },
  { id: 'effect_adj', label: 'FX Grade', kind: 'effect', role: 'adjustment' },
  { id: 'text_overlay', label: 'T1 Text', kind: 'text', role: 'text' },
  { id: 'audio_main', label: 'A1 Music', kind: 'audio', role: 'music' },
  { id: 'audio_sfx', label: 'A2 SFX/VO', kind: 'audio', role: 'sfx' },
];

export const DEFAULT_TRANSFORM = Object.freeze({
  scale: 1.0,
  posX: 0.0,
  posY: 0.0,
  rotation: 0.0,
  flipH: false,
  flipV: false,
  cropL: 0.0,
  cropR: 0.0,
  cropT: 0.0,
  cropB: 0.0,
});

export const DEFAULT_COLOR = Object.freeze({
  shadowLift: 0.45,
  exposure: 0.08,
  contrast: 0.14,
  saturation: 0.10,
  warmth: 0.04,
  clarity: 0.22,
  ocrCrisp: 0.10,
  lut: 'none',
  halation: 0.20,
  spotlight: 0.15,
  spotX: 0.50,
  spotY: 0.44,
  grain: 0.06,
});

export const DEFAULT_RETOUCH = Object.freeze({
  enabled: true,
  skinSmooth: 0.0,
  skinBrighten: 0.0,
  blemishClean: 0.0,
  rosyBlush: 0.0,
  lipTint: 0.0,
  teethWhiten: 0.0,
  slimFace: 0.0,
  vLineChin: 0.0,
  enlargeEyes: 0.0,
  slimNose: 0.0,
  longLegs: 0.0,
  slimWaist: 0.0,
  narrowShoulders: 0.0,
});

export const DEFAULT_CUTOUT = Object.freeze({
  enabled: false,
  mode: 'blur',
  bgColor: '#0e0b16',
});

export const DEFAULT_TEXT_STYLE = Object.freeze({
  content: 'Lumina Studio',
  fontSize: 46,
  fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  color: '#ffffff',
  bgColor: 'rgba(9,10,13,0.72)',
  showBg: false,
  bold: true,
  yOffset: 0.0,
  xOffset: 0.0,
  letterSpacing: 0,
  strokeWidth: 0.08,
  shadowBlur: 0,
  behindSubject: false,
});

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function createEmptyProject() {
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: uid('proj'),
    title: 'Untitled Pro Edit',
    canvas: {
      aspect: 'original',
      bgColor: '#000000',
      frameStyle: 'none',
      mpPreset: 'auto',
      customW: 1080,
      customH: 1920,
      fps: 30,
      bitrateMbps: 10,
      format: 'mp4_studio',
    },
    assets: {},
    markers: [],
    tracks: TRACK_DEFS.map((t) => ({
      ...t,
      muted: false,
      hidden: false,
      solo: false,
      locked: false,
      clips: [],
    })),
    ui: {
      playhead: 0,
      zoomPxPerSec: 96,
      rippleDelete: true,
      snapEnabled: true,
      toolMode: 'select',
      selectedClipId: null,
      loop: true,
    },
    audioMaster: {
      voiceClean: 0.55,
      voiceBoost: 0.40,
      studioReverb: false,
    },
  };
}

export function createVideoClip({
  assetId,
  name,
  startTime = 0,
  sourceIn = 0,
  sourceOut = 4.0,
  speed = 1.0,
  isOverlay = false,
  sampleUrl = null,
}) {
  const dur = Math.max(0.2, (sourceOut - sourceIn) / Math.max(0.25, speed));
  return {
    id: uid('clip'),
    kind: 'video',
    assetId,
    name: name || 'Video Clip',
    sampleUrl: sampleUrl || null,
    startTime: Number(startTime.toFixed(3)),
    duration: Number(dur.toFixed(3)),
    sourceIn: Number(sourceIn.toFixed(3)),
    sourceOut: Number(sourceOut.toFixed(3)),
    speed: Number(speed),
    opacity: isOverlay ? 0.94 : 1.0,
    blendMode: 'normal',
    muted: false,
    volume: 1.0,
    fadeIn: 0.0,
    fadeOut: 0.0,
    transitionIn: 'none',
    transitionDuration: 0.5,
    transform: isOverlay
      ? { ...DEFAULT_TRANSFORM, scale: 0.36, posX: 0.30, posY: -0.26 }
      : { ...DEFAULT_TRANSFORM },
    color: { ...DEFAULT_COLOR },
    retouch: { ...DEFAULT_RETOUCH },
    cutout: { ...DEFAULT_CUTOUT },
    keyframes: {},
    aiHistory: [],
  };
}

export function createImageClip({
  assetId,
  name,
  startTime = 0,
  duration = 3.0,
  isOverlay = false,
}) {
  return {
    id: uid('img'),
    kind: 'image',
    assetId,
    name: name || 'Image Clip',
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    sourceIn: 0,
    sourceOut: Number(Math.max(0.3, duration).toFixed(3)),
    speed: 1.0,
    opacity: isOverlay ? 0.95 : 1.0,
    blendMode: 'normal',
    muted: true,
    volume: 0,
    fadeIn: 0,
    fadeOut: 0,
    transitionIn: 'none',
    transitionDuration: 0.45,
    transform: isOverlay
      ? { ...DEFAULT_TRANSFORM, scale: 0.42, posX: 0.25, posY: -0.20 }
      : { ...DEFAULT_TRANSFORM },
    color: { ...DEFAULT_COLOR },
    retouch: { ...DEFAULT_RETOUCH },
    cutout: { ...DEFAULT_CUTOUT },
    keyframes: {},
    aiHistory: [],
  };
}

export function createColorClip({
  name = 'Slate Matte',
  bgColor = '#0f172a',
  startTime = 0,
  duration = 2.5,
}) {
  return {
    id: uid('col'),
    kind: 'color',
    assetId: null,
    name,
    bgColor,
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    sourceIn: 0,
    sourceOut: Number(Math.max(0.3, duration).toFixed(3)),
    speed: 1.0,
    opacity: 1.0,
    blendMode: 'normal',
    muted: true,
    volume: 0,
    transitionIn: 'none',
    transitionDuration: 0.45,
    transform: { ...DEFAULT_TRANSFORM },
    color: { ...DEFAULT_COLOR },
    retouch: { ...DEFAULT_RETOUCH },
    cutout: { ...DEFAULT_CUTOUT },
    keyframes: {},
  };
}

export function createAudioClip({
  assetId,
  name,
  startTime = 0,
  sourceIn = 0,
  sourceOut = 8.0,
  speed = 1.0,
  volume = 0.85,
  fadeIn = 0.2,
  fadeOut = 0.35,
  colorTag = '#14B8A6',
  audioRole = 'music',
}) {
  const dur = Math.max(0.15, (sourceOut - sourceIn) / Math.max(0.25, speed));
  return {
    id: uid('aud'),
    kind: 'audio',
    audioRole,
    assetId,
    name: name || 'Audio Clip',
    startTime: Number(startTime.toFixed(3)),
    duration: Number(dur.toFixed(3)),
    sourceIn: Number(sourceIn.toFixed(3)),
    sourceOut: Number(sourceOut.toFixed(3)),
    speed: Number(speed),
    volume: Number(volume),
    muted: false,
    fadeIn: Number(fadeIn),
    fadeOut: Number(fadeOut),
    colorTag,
    keyframes: {},
  };
}

export function createTextClip({
  content = 'Lumina Studio',
  startTime = 0,
  duration = 2.5,
  behindSubject = false,
  stylePatch = {},
}) {
  return {
    id: uid('txt'),
    kind: 'text',
    name: (content || 'Title').slice(0, 20),
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    opacity: 1.0,
    style: { ...DEFAULT_TEXT_STYLE, content, behindSubject, ...stylePatch },
    keyframes: {},
  };
}

export function createStickerClip({
  shape = 'emoji', // 'emoji' | 'arrow' | 'box' | 'blur' | 'progress'
  content = '✨',
  name = 'Sticker',
  startTime = 0,
  duration = 2.5,
  color = '#4F7CFF',
  scale = 1.0,
  posX = 0.0,
  posY = 0.0,
}) {
  return {
    id: uid('stk'),
    kind: 'sticker',
    shape,
    content,
    name,
    color,
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    opacity: 1.0,
    transform: { ...DEFAULT_TRANSFORM, scale, posX, posY },
    keyframes: {},
  };
}

export function createEffectClip({
  name = 'Cinema Glow FX',
  startTime = 0,
  duration = 2.5,
  preset = 'teal_orange',
  colorDelta = null,
}) {
  return {
    id: uid('fx'),
    kind: 'effect',
    name,
    preset,
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    strength: 0.78,
    colorDelta: colorDelta || {
      contrast: 0.14,
      saturation: 0.18,
      halation: 0.36,
      spotlight: 0.22,
      warmth: 0.08,
    },
  };
}

export function sanitizeProject(raw) {
  const base = createEmptyProject();
  if (!raw || typeof raw !== 'object') return base;
  const merged = deepClone(base);
  merged.title = typeof raw.title === 'string' ? raw.title.slice(0, 80) : base.title;
  merged.canvas = { ...base.canvas, ...(raw.canvas || {}) };
  merged.audioMaster = { ...base.audioMaster, ...(raw.audioMaster || {}) };
  merged.ui = { ...base.ui, ...(raw.ui || {}) };
  merged.markers = Array.isArray(raw.markers) ? deepClone(raw.markers) : [];
  if (raw.assets && typeof raw.assets === 'object') {
    merged.assets = deepClone(raw.assets);
  }
  if (Array.isArray(raw.tracks) && raw.tracks.length > 0) {
    merged.tracks = raw.tracks.map((tr) => ({
      id: String(tr.id || uid('trk')),
      label: String(tr.label || 'Track'),
      kind: String(tr.kind || 'video'),
      role: String(tr.role || 'overlay'),
      muted: Boolean(tr.muted),
      hidden: Boolean(tr.hidden),
      solo: Boolean(tr.solo),
      locked: Boolean(tr.locked),
      clips: Array.isArray(tr.clips) ? deepClone(tr.clips) : [],
    }));
  }
  return merged;
}
