/**
 * Lumina Studio Pro NLE — Non-Destructive TimelineProjectSchema (v2.0.0)
 * Every edit (split, trim, reorder, speed, color, beauty, body warp, text, audio fade, cutout)
 * is stored strictly as JSON project state for real-time preview, 50-step Undo/Redo, and export.
 */

export const SCHEMA_VERSION = '2.0.0';

export const TRACK_DEFS = [
  { id: 'video_main', label: 'V1 Main', kind: 'video', role: 'main' },
  { id: 'video_overlay', label: 'V2 PIP', kind: 'video', role: 'overlay' },
  { id: 'effect_adj', label: 'FX Grade', kind: 'effect', role: 'adjustment' },
  { id: 'text_overlay', label: 'T1 Text', kind: 'text', role: 'text' },
  { id: 'audio_main', label: 'A1 Audio', kind: 'audio', role: 'audio' },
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
  mode: 'blur', // 'blur' | 'solid' | 'gradient' | 'behind_text'
  bgColor: '#0e0b16',
});

export const DEFAULT_TEXT_STYLE = Object.freeze({
  content: 'Lumina Studio',
  fontSize: 46,
  color: '#ffffff',
  bgColor: 'rgba(0,0,0,0.35)',
  showBg: false,
  bold: true,
  yOffset: 0.0,
  xOffset: 0.0,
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
    title: 'Untitled Cinema Edit',
    canvas: {
      aspect: 'original',
      frameStyle: 'none',
      mpPreset: 'auto',
      customW: 1080,
      customH: 1920,
      fps: 30,
      bitrateMbps: 8,
      format: 'mp4_studio',
    },
    assets: {},
    tracks: TRACK_DEFS.map((t) => ({
      ...t,
      muted: false,
      hidden: false,
      clips: [],
    })),
    ui: {
      playhead: 0,
      zoomPxPerSec: 96,
      rippleDelete: true,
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
    opacity: isOverlay ? 0.92 : 1.0,
    muted: false,
    volume: 1.0,
    fadeIn: 0.0,
    fadeOut: 0.0,
    transitionIn: 'none', // 'none' | 'crossfade' | 'wipe' | 'zoom' | 'flash'
    transitionDuration: 0.45,
    transform: isOverlay
      ? { ...DEFAULT_TRANSFORM, scale: 0.36, posX: 0.30, posY: -0.26 }
      : { ...DEFAULT_TRANSFORM },
    color: { ...DEFAULT_COLOR },
    retouch: { ...DEFAULT_RETOUCH },
    cutout: { ...DEFAULT_CUTOUT },
    aiHistory: [],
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
  fadeIn = 0.25,
  fadeOut = 0.5,
  colorTag = '#e11d48',
}) {
  const dur = Math.max(0.2, (sourceOut - sourceIn) / Math.max(0.25, speed));
  return {
    id: uid('aud'),
    kind: 'audio',
    assetId,
    name: name || 'Audio Track',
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
  };
}

export function createTextClip({
  content = 'Lumina Studio',
  startTime = 0,
  duration = 2.5,
  behindSubject = false,
}) {
  return {
    id: uid('txt'),
    kind: 'text',
    name: content.slice(0, 18) || 'Title',
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    opacity: 1.0,
    style: { ...DEFAULT_TEXT_STYLE, content, behindSubject },
  };
}

export function createEffectClip({
  name = 'Cinema Glow FX',
  startTime = 0,
  duration = 2.5,
  preset = 'teal_orange',
}) {
  return {
    id: uid('fx'),
    kind: 'effect',
    name,
    preset,
    startTime: Number(startTime.toFixed(3)),
    duration: Number(Math.max(0.3, duration).toFixed(3)),
    strength: 0.75,
    colorDelta: {
      contrast: 0.14,
      saturation: 0.16,
      halation: 0.38,
      spotlight: 0.24,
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
  if (raw.assets && typeof raw.assets === 'object') {
    merged.assets = deepClone(raw.assets);
  }
  if (Array.isArray(raw.tracks)) {
    merged.tracks = TRACK_DEFS.map((def) => {
      const found = raw.tracks.find((t) => t && t.id === def.id);
      return {
        ...def,
        muted: Boolean(found?.muted),
        hidden: Boolean(found?.hidden),
        clips: Array.isArray(found?.clips) ? deepClone(found.clips) : [],
      };
    });
  }
  return merged;
}
