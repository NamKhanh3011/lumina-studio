/**
 * Lumina Studio Pro NLE — Reactive Non-Destructive Project Store with 50-Step Undo/Redo
 */

import {
  createEmptyProject,
  deepClone,
  sanitizeProject,
  uid,
} from './project-schema.js';

const STORAGE_KEY = 'lumina_studio_pro_timeline_v2';
const MAX_HISTORY = 50;

export class ProjectStore {
  constructor() {
    this.project = createEmptyProject();
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = new Set();
    this.saveTimer = null;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(reason = 'update') {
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
        // Strip transient blob: URLs before persisting metadata
        for (const [id, asset] of Object.entries(snapshot.assets || {})) {
          if (asset && typeof asset.url === 'string' && asset.url.startsWith('blob:')) {
            asset.ephemeral = true;
            asset.url = '';
          }
          if (asset && asset.peaks && asset.peaks.length > 200) {
            asset.peaks = asset.peaks.slice(0, 200);
          }
          snapshot.assets[id] = asset;
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota errors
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
    return Math.max(0.5, Number(maxEnd.toFixed(3)));
  }

  getTrackEnd(trackId) {
    const track = this.getTrack(trackId);
    if (!track || !track.clips.length) return 0;
    return Math.max(...track.clips.map((c) => c.startTime + c.duration));
  }

  addClip(trackId, clip, recordUndo = true) {
    const track = this.getTrack(trackId);
    if (!track) return null;
    if (recordUndo) this._pushUndo();
    track.clips.push(clip);
    track.clips.sort((a, b) => a.startTime - b.startTime);
    this.project.ui.selectedClipId = clip.id;
    this._emit('addClip');
    return clip;
  }

  selectClip(clipId) {
    if (this.project.ui.selectedClipId === clipId) return;
    this.project.ui.selectedClipId = clipId || null;
    this._emit('select');
  }

  setPlayhead(sec) {
    const maxD = this.getTotalDuration();
    const clamped = Math.max(0, Math.min(maxD, Number(sec) || 0));
    this.project.ui.playhead = clamped;
    this._emit('playhead');
  }

  setZoom(pxPerSec) {
    this.project.ui.zoomPxPerSec = Math.max(28, Math.min(260, Math.round(pxPerSec)));
    this._emit('zoom');
  }

  setRippleDelete(enabled) {
    this.project.ui.rippleDelete = Boolean(enabled);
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

  updateClip(clipId, updater, recordUndo = false) {
    const found = this.findClip(clipId);
    if (!found) return null;
    if (recordUndo) this._pushUndo();
    if (typeof updater === 'function') {
      updater(found.clip, found.track);
    } else if (updater && typeof updater === 'object') {
      Object.assign(found.clip, updater);
    }
    found.track.clips.sort((a, b) => a.startTime - b.startTime);
    this._emit('updateClip');
    return found.clip;
  }

  checkpointUndo() {
    this._pushUndo();
  }

  splitClipAtPlayhead(targetClipId = null) {
    const t = this.project.ui.playhead;
    let found = targetClipId ? this.findClip(targetClipId) : this.getSelectedClip();
    if (!found || t <= found.clip.startTime + 0.08 || t >= found.clip.startTime + found.clip.duration - 0.08) {
      // Fall back to clip under playhead on video_main or any track
      for (const tid of ['video_main', 'audio_main', 'video_overlay', 'text_overlay', 'effect_adj']) {
        const tr = this.getTrack(tid);
        const c = tr?.clips.find((cl) => t > cl.startTime + 0.08 && t < cl.startTime + cl.duration - 0.08);
        if (c) {
          found = { track: tr, clip: c };
          break;
        }
      }
    }
    if (!found) return null;

    const { track, clip } = found;
    const localOffset = t - clip.startTime;
    if (localOffset < 0.08 || clip.duration - localOffset < 0.08) return null;

    this._pushUndo();
    const right = deepClone(clip);
    right.id = uid(clip.kind === 'audio' ? 'aud' : clip.kind === 'text' ? 'txt' : clip.kind === 'effect' ? 'fx' : 'clip');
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
    if (!found) return;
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
    if (!found) return;
    if (recordUndo) this._pushUndo();
    found.clip.startTime = Number(Math.max(0, newStartTime).toFixed(3));
    found.track.clips.sort((a, b) => a.startTime - b.startTime);
    this._emit('move');
  }

  reorderClip(clipId, direction) {
    const found = this.findClip(clipId);
    if (!found) return false;
    const { track, index } = found;
    const targetIdx = index + (direction < 0 ? -1 : 1);
    if (targetIdx < 0 || targetIdx >= track.clips.length) return false;
    this._pushUndo();
    const list = [...track.clips];
    const tmp = list[index];
    list[index] = list[targetIdx];
    list[targetIdx] = tmp;
    // Reflow sequentially on the track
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
    if (!found) return null;
    this._pushUndo();
    const copy = deepClone(found.clip);
    copy.id = uid(found.clip.kind === 'audio' ? 'aud' : found.clip.kind === 'text' ? 'txt' : found.clip.kind === 'effect' ? 'fx' : 'clip');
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
    if (!found) return false;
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
    if (!found) return null;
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
    const active = {
      mainClip: null,
      mainPrevClip: null,
      overlayClips: [],
      effectClips: [],
      textClips: [],
      audioClips: [],
    };
    for (const track of this.project.tracks) {
      if (track.hidden && track.kind !== 'audio') continue;
      for (const clip of track.clips) {
        const inRange = t >= clip.startTime && t < clip.startTime + clip.duration;
        if (track.id === 'video_main') {
          if (inRange) {
            active.mainClip = clip;
          } else if (clip.startTime + clip.duration <= t + 0.02) {
            if (!active.mainPrevClip || (clip.startTime + clip.duration) > (active.mainPrevClip.startTime + active.mainPrevClip.duration)) {
              active.mainPrevClip = clip;
            }
          }
        } else if (track.id === 'video_overlay' && inRange) {
          active.overlayClips.push(clip);
        } else if (track.id === 'effect_adj' && inRange) {
          active.effectClips.push(clip);
        } else if (track.id === 'text_overlay' && inRange) {
          active.textClips.push(clip);
        } else if (track.id === 'audio_main' && inRange && !track.muted && !clip.muted) {
          active.audioClips.push(clip);
        }
      }
    }
    return active;
  }

  toJSON() {
    return JSON.stringify(this.project, null, 2);
  }

  loadJSON(jsonText) {
    const parsed = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
    this._pushUndo();
    this.project = sanitizeProject(parsed);
    this._emit('load');
    return this.project;
  }
}
