/**
 * Lumina Studio Pro NLE — Reactive Non-Destructive Project Store (v3.0)
 * 50-step Undo/Redo, dynamic tracks, Insert/Overwrite/Append, Lock/Solo/Mute/Hide,
 * Copy/Paste clipboard, Timeline Markers, and Magnetic Snapping state.
 */

import {
  createEmptyProject,
  deepClone,
  sanitizeProject,
  uid,
} from './project-schema.js';

const STORAGE_KEY = 'lumina_studio_pro_timeline_v3';
const MAX_HISTORY = 50;

export class ProjectStore {
  constructor() {
    this.project = createEmptyProject();
    this.undoStack = [];
    this.redoStack = [];
    this.clipboard = null;
    this.listeners = new Set();
    this.saveTimer = null;
    this.saveState = 'saved';
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(reason = 'update') {
    if (reason !== 'playhead' && reason !== 'select' && reason !== 'zoom') {
      this.saveState = 'saving';
    }
    for (const fn of this.listeners) {
      try {
        fn(this.project, reason);
      } catch (err) {
        console.error('[ProjectStore listener error]', err);
      }
    }
    this._scheduleAutosave();
  }

  _scheduleAutosave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        const snapshot = deepClone(this.project);
        for (const [id, asset] of Object.entries(snapshot.assets || {})) {
          if (asset && typeof asset.url === 'string' && asset.url.startsWith('blob:')) {
            asset.ephemeral = true;
            asset.url = '';
          }
          if (asset && asset.peaks && asset.peaks.length > 180) {
            asset.peaks = asset.peaks.slice(0, 180);
          }
          snapshot.assets[id] = asset;
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        this.saveState = 'saved';
      } catch {
        this.saveState = 'saved';
      }
    }, 350);
  }

  _pushUndo() {
    this.undoStack.push(deepClone(this.project));
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    if (!this.canUndo) return false;
    this.redoStack.push(deepClone(this.project));
    this.project = this.undoStack.pop();
    this._emit('undo');
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    this.undoStack.push(deepClone(this.project));
    this.project = this.redoStack.pop();
    this._emit('redo');
    return true;
  }

  getTrack(trackId) {
    return this.project.tracks.find((t) => t.id === trackId) || null;
  }

  addTrack(kind = 'video') {
    this._pushUndo();
    const isAud = kind === 'audio';
    const existing = this.project.tracks.filter((t) => t.kind === kind).length;
    const num = existing + 1;
    const newTrack = {
      id: uid(isAud ? 'audtrk' : 'vidtrk'),
      label: isAud ? `A${num} Layer` : `V${num} Overlay`,
      kind: isAud ? 'audio' : 'video',
      role: isAud ? 'music' : 'overlay',
      muted: false,
      hidden: false,
      solo: false,
      locked: false,
      clips: [],
    };
    if (isAud) {
      this.project.tracks.push(newTrack);
    } else {
      const fxIdx = this.project.tracks.findIndex((t) => t.kind === 'effect');
      if (fxIdx >= 0) this.project.tracks.splice(fxIdx, 0, newTrack);
      else this.project.tracks.unshift(newTrack);
    }
    this._emit('trackAdd');
    return newTrack;
  }

  findClip(clipId) {
    if (!clipId) return null;
    for (const track of this.project.tracks) {
      const idx = track.clips.findIndex((c) => c.id === clipId);
      if (idx !== -1) return { track, clip: track.clips[idx], index: idx };
    }
    return null;
  }

  getSelectedClip() {
    return this.findClip(this.project.ui.selectedClipId);
  }

  getAsset(assetId) {
    return assetId ? (this.project.assets[assetId] || null) : null;
  }

  addAsset(asset) {
    const id = asset.id || uid('asset');
    this.project.assets[id] = { ...asset, id };
    this._emit('asset');
    return this.project.assets[id];
  }

  getTotalDuration() {
    let maxEnd = 0;
    for (const track of this.project.tracks) {
      for (const clip of track.clips) {
        const end = (clip.startTime || 0) + (clip.duration || 0);
        if (end > maxEnd) maxEnd = end;
      }
    }
    return Math.max(1.0, Number(maxEnd.toFixed(3)));
  }

  getTrackEnd(trackId) {
    const track = this.getTrack(trackId);
    if (!track || !track.clips.length) return 0;
    return Math.max(...track.clips.map((c) => c.startTime + c.duration));
  }

  addClip(trackId, clip, recordUndo = true) {
    const track = this.getTrack(trackId);
    if (!track || track.locked) return null;
    if (recordUndo) this._pushUndo();
    track.clips.push(clip);
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = clip.id;
    this._emit('addClip');
    return clip;
  }

  /**
   * Insert a clip using mode: 'append' | 'insert' (pushes later clips) | 'overwrite' (places at startTime).
   */
  insertClip(trackId, clip, mode = 'append') {
    const track = this.getTrack(trackId);
    if (!track || track.locked) return null;
    this._pushUndo();
    if (mode === 'insert') {
      const at = Number(clip.startTime ?? this.project.ui.playhead);
      const dur = Number(clip.duration || 1.0);
      for (const c of track.clips) {
        if (c.startTime >= at - 0.02) {
          c.startTime = Number((c.startTime + dur).toFixed(3));
        }
      }
      clip.startTime = Number(Math.max(0, at).toFixed(3));
    } else if (mode === 'overwrite') {
      clip.startTime = Number(Math.max(0, clip.startTime ?? this.project.ui.playhead).toFixed(3));
    } else {
      clip.startTime = Number(this.getTrackEnd(trackId).toFixed(3));
    }
    track.clips.push(clip);
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = clip.id;
    this._emit('insertClip');
    return clip;
  }

  selectClip(clipId) {
    if (this.project.ui.selectedClipId === clipId) return;
    this.project.ui.selectedClipId = clipId || null;
    this._emit('select');
  }

  setProjectTitle(title) {
    this.project.title = String(title || 'Untitled Pro Edit').trim().slice(0, 80);
    this._emit('title');
  }

  setPlayhead(sec) {
    const maxD = Math.max(this.getTotalDuration(), Number(sec) || 0);
    this.project.ui.playhead = Math.max(0, Math.min(maxD, Number(sec) || 0));
    this._emit('playhead');
  }

  setZoom(pxPerSec) {
    this.project.ui.zoomPxPerSec = Math.max(24, Math.min(280, Math.round(pxPerSec)));
    this._emit('zoom');
  }

  setRippleDelete(enabled) {
    this.project.ui.rippleDelete = Boolean(enabled);
    this._emit('ui');
  }

  setSnapEnabled(enabled) {
    this.project.ui.snapEnabled = Boolean(enabled);
    this._emit('ui');
  }

  setToolMode(mode) {
    this.project.ui.toolMode = mode === 'split' ? 'split' : 'select';
    this._emit('ui');
  }

  setCanvasConfig(patch) {
    Object.assign(this.project.canvas, patch);
    this._emit('canvas');
  }

  setAudioMaster(patch) {
    Object.assign(this.project.audioMaster, patch);
    this._emit('audioMaster');
  }

  toggleTrackMute(trackId) {
    const track = this.getTrack(trackId);
    if (!track) return;
    track.muted = !track.muted;
    this._emit('track');
  }

  toggleTrackHidden(trackId) {
    const track = this.getTrack(trackId);
    if (!track) return;
    track.hidden = !track.hidden;
    this._emit('track');
  }

  toggleTrackSolo(trackId) {
    const track = this.getTrack(trackId);
    if (!track) return;
    track.solo = !track.solo;
    this._emit('track');
  }

  toggleTrackLock(trackId) {
    const track = this.getTrack(trackId);
    if (!track) return;
    track.locked = !track.locked;
    this._emit('track');
  }

  addMarker(timeSec = null, label = '') {
    this._pushUndo();
    const t = Number((timeSec ?? this.project.ui.playhead).toFixed(3));
    const marker = {
      id: uid('mkr'),
      time: Math.max(0, t),
      label: label || `M${this.project.markers.length + 1}`,
      color: '#F59E0B',
    };
    this.project.markers.push(marker);
    this.project.markers.sort((a, b) => a.time - b.time);
    this._emit('marker');
    return marker;
  }

  removeMarker(markerId) {
    this._pushUndo();
    this.project.markers = this.project.markers.filter((m) => m.id !== markerId);
    this._emit('marker');
  }

  updateClip(clipId, updater, recordUndo = false) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return null;
    if (recordUndo) this._pushUndo();
    if (typeof updater === 'function') updater(found.clip, found.track);
    else if (updater && typeof updater === 'object') Object.assign(found.clip, updater);
    found.track.clips.sort((a, b) => a.startTime - b.startTime);
    this._emit('updateClip');
    return found.clip;
  }

  checkpointUndo() {
    this._pushUndo();
  }

  copyClip(clipId) {
    const found = this.findClip(clipId);
    if (!found) return false;
    this.clipboard = { trackId: found.track.id, clip: deepClone(found.clip) };
    return true;
  }

  pasteClipAtPlayhead() {
    if (!this.clipboard) return null;
    const track = this.getTrack(this.clipboard.trackId) || this.getTrack('video_main');
    if (!track || track.locked) return null;
    this._pushUndo();
    const copy = deepClone(this.clipboard.clip);
    copy.id = uid(copy.kind === 'audio' ? 'aud' : copy.kind === 'text' ? 'txt' : copy.kind === 'sticker' ? 'stk' : copy.kind === 'effect' ? 'fx' : 'clip');
    copy.startTime = Number(this.project.ui.playhead.toFixed(3));
    track.clips.push(copy);
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = copy.id;
    this._emit('paste');
    return copy;
  }

  splitClipAtPlayhead(targetClipId = null) {
    const t = this.project.ui.playhead;
    let found = targetClipId ? this.findClip(targetClipId) : this.getSelectedClip();
    if (!found || found.track.locked || t <= found.clip.startTime + 0.08 || t >= found.clip.startTime + found.clip.duration - 0.08) {
      for (const tr of this.project.tracks) {
        if (tr.locked) continue;
        const c = tr.clips.find((cl) => t > cl.startTime + 0.08 && t < cl.startTime + cl.duration - 0.08);
        if (c) {
          found = { track: tr, clip: c };
          break;
        }
      }
    }
    if (!found || found.track.locked) return null;

    const { track, clip } = found;
    const localOffset = t - clip.startTime;
    if (localOffset < 0.08 || clip.duration - localOffset < 0.08) return null;

    this._pushUndo();
    const right = deepClone(clip);
    right.id = uid(clip.kind === 'audio' ? 'aud' : clip.kind === 'text' ? 'txt' : clip.kind === 'sticker' ? 'stk' : clip.kind === 'effect' ? 'fx' : 'clip');
    right.startTime = Number(t.toFixed(3));
    right.duration = Number((clip.duration - localOffset).toFixed(3));

    if (clip.kind === 'video' || clip.kind === 'audio') {
      const speed = Math.max(0.25, Number(clip.speed || 1));
      const splitSourceTime = Number((clip.sourceIn + localOffset * speed).toFixed(3));
      right.sourceIn = splitSourceTime;
      right.sourceOut = clip.sourceOut;
      clip.sourceOut = splitSourceTime;
      if (right.transitionIn) right.transitionIn = 'none';
    }

    clip.duration = Number(localOffset.toFixed(3));
    track.clips.push(right);
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = right.id;
    this._emit('split');
    return { left: clip, right };
  }

  trimClip(clipId, edge, newTimelineTime, recordUndo = false) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return;
    if (recordUndo) this._pushUndo();
    const { clip } = found;
    const asset = this.getAsset(clip.assetId);
    const maxSrcDur = asset?.duration || (clip.sourceOut ? clip.sourceOut + 30 : 300);
    const speed = Math.max(0.25, Number(clip.speed || 1));
    const minDur = 0.2;

    if (edge === 'left') {
      const maxStart = clip.startTime + clip.duration - minDur;
      const clampedStart = Math.max(0, Math.min(maxStart, newTimelineTime));
      const delta = clampedStart - clip.startTime;
      if (clip.kind === 'video' || clip.kind === 'audio') {
        const nextSrcIn = Math.max(0, clip.sourceIn + delta * speed);
        const appliedDelta = (nextSrcIn - clip.sourceIn) / speed;
        clip.sourceIn = Number(nextSrcIn.toFixed(3));
        clip.startTime = Number((clip.startTime + appliedDelta).toFixed(3));
        clip.duration = Number(Math.max(minDur, clip.duration - appliedDelta).toFixed(3));
      } else {
        clip.startTime = Number(clampedStart.toFixed(3));
        clip.duration = Number(Math.max(minDur, clip.duration - delta).toFixed(3));
      }
    } else if (edge === 'right') {
      const minEnd = clip.startTime + minDur;
      const clampedEnd = Math.max(minEnd, newTimelineTime);
      const nextDur = clampedEnd - clip.startTime;
      if (clip.kind === 'video' || clip.kind === 'audio') {
        const nextSrcOut = Math.min(maxSrcDur, clip.sourceIn + nextDur * speed);
        clip.sourceOut = Number(nextSrcOut.toFixed(3));
        clip.duration = Number(Math.max(minDur, (clip.sourceOut - clip.sourceIn) / speed).toFixed(3));
      } else {
        clip.duration = Number(nextDur.toFixed(3));
      }
    }
    this._emit('trim');
  }

  moveClip(clipId, newStartTime, recordUndo = false) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return;
    if (recordUndo) this._pushUndo();
    found.clip.startTime = Number(Math.max(0, newStartTime).toFixed(3));
    found.track.clips.sort((a, b) => a.startTime - b.startTime);
    this._emit('move');
  }

  reorderClip(clipId, direction) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return false;
    const { track, index } = found;
    const targetIdx = index + (direction < 0 ? -1 : 1);
    if (targetIdx < 0 || targetIdx >= track.clips.length) return false;
    this._pushUndo();
    const list = [...track.clips];
    const tmp = list[index];
    list[index] = list[targetIdx];
    list[targetIdx] = tmp;
    let cursor = Math.min(...list.map((c) => c.startTime));
    for (const c of list) {
      c.startTime = Number(cursor.toFixed(3));
      cursor += c.duration;
    }
    track.clips = list;
    this._emit('reorder');
    return true;
  }

  duplicateClip(clipId) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return null;
    this._pushUndo();
    const copy = deepClone(found.clip);
    copy.id = uid(found.clip.kind === 'audio' ? 'aud' : found.clip.kind === 'text' ? 'txt' : found.clip.kind === 'sticker' ? 'stk' : found.clip.kind === 'effect' ? 'fx' : 'clip');
    copy.startTime = Number((found.clip.startTime + found.clip.duration).toFixed(3));
    copy.name = `${found.clip.name} Copy`;
    found.track.clips.push(copy);
    found.track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = copy.id;
    this._emit('duplicate');
    return copy;
  }

  deleteClip(clipId) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return false;
    this._pushUndo();
    const { track, clip } = found;
    const removedStart = clip.startTime;
    const removedDur = clip.duration;
    track.clips = track.clips.filter((c) => c.id !== clipId);

    if (this.project.ui.rippleDelete && track.kind === 'video' && track.role === 'main') {
      for (const c of track.clips) {
        if (c.startTime > removedStart) {
          c.startTime = Number(Math.max(0, c.startTime - removedDur).toFixed(3));
        }
      }
    }
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = track.clips[0]?.id || null;
    this._emit('delete');
    return true;
  }

  replaceClipAsset(clipId, newAsset, labelTag = 'AI Processed') {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return null;
    this._pushUndo();
    const saved = this.addAsset(newAsset);
    const clip = found.clip;
    clip.aiHistory = Array.isArray(clip.aiHistory) ? clip.aiHistory : [];
    clip.aiHistory.push({ label: labelTag, prevAssetId: clip.assetId, at: Date.now() });
    clip.assetId = saved.id;
    clip.sampleUrl = saved.url;
    clip.sourceIn = 0;
    clip.sourceOut = Number((saved.duration || clip.duration).toFixed(3));
    clip.duration = Number((clip.sourceOut / Math.max(0.25, clip.speed || 1)).toFixed(3));
    this._emit('replaceAsset');
    return clip;
  }

  getActiveClipsAt(timeSec) {
    const t = Math.max(0, Number(timeSec) || 0);
    const anyAudioSolo = this.project.tracks.some((tr) => tr.kind === 'audio' && tr.solo);
    const active = {
      mainClip: null,
      mainPrevClip: null,
      overlayClips: [],
      effectClips: [],
      textClips: [],
      stickerClips: [],
      audioClips: [],
    };
    for (const track of this.project.tracks) {
      if (track.hidden && track.kind !== 'audio') continue;
      for (const clip of track.clips) {
        const inRange = t >= clip.startTime && t < clip.startTime + clip.duration;
        if (track.id === 'video_main') {
          if (inRange) active.mainClip = clip;
          else if (clip.startTime + clip.duration <= t + 0.02) {
            if (!active.mainPrevClip || (clip.startTime + clip.duration) > (active.mainPrevClip.startTime + active.mainPrevClip.duration)) {
              active.mainPrevClip = clip;
            }
          }
        } else if (track.kind === 'video' && inRange) {
          active.overlayClips.push(clip);
        } else if (track.kind === 'effect' && inRange) {
          active.effectClips.push(clip);
        } else if (track.kind === 'text' && inRange) {
          if (clip.kind === 'sticker') active.stickerClips.push(clip);
          else active.textClips.push(clip);
        } else if (track.kind === 'audio' && inRange && !track.muted && !clip.muted && (!anyAudioSolo || track.solo)) {
          active.audioClips.push(clip);
        }
      }
    }
    return active;
  }

  toJSON() {
    return JSON.stringify(this.project, null, 2);
  }

  resetProject(title = 'Untitled Pro Edit') {
    this._pushUndo();
    this.project = createEmptyProject();
    this.project.title = String(title || 'Untitled Pro Edit').trim().slice(0, 80);
    this._emit('load');
    return this.project;
  }

  loadJSON(jsonText) {
    const parsed = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
    this._pushUndo();
    this.project = sanitizeProject(parsed);
    this._emit('load');
    return this.project;
  }
}
