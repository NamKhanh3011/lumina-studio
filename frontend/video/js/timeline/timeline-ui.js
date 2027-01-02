/**
 * Lumina Studio Pro NLE — CapCut-Style Interactive Multi-Track Timeline UI
 * Renders ruler + playhead + 5 tracks (V1, V2, FX, T1, A1) with:
 *  - Left/Right Trim Drag Handles
 *  - Horizontal Clip Move Drag
 *  - Real Audio Waveform Canvas inside every Audio Clip
 *  - Transition badges, Speed badges, Cutout/AI badges
 *  - Track Mute & Hide buttons
 */

function drawWaveformCanvas(canvas, peaks, color = '#ff8fb7') {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!peaks || !peaks.length) return;
  const bars = Math.min(peaks.length, Math.max(12, Math.floor(w / 3)));
  const step = w / bars;
  const mid = h * 0.5;
  ctx.fillStyle = color;
  for (let i = 0; i < bars; i++) {
    const pIdx = Math.floor((i / bars) * peaks.length);
    const amp = Math.max(0.08, peaks[pIdx] || 0);
    const barH = Math.max(2, amp * (h - 6));
    ctx.fillRect(i * step, mid - barH / 2, Math.max(1.5, step * 0.62), barH);
  }
}

export class TimelineUI {
  /**
   * @param {{ store: import('./project-store.js').ProjectStore, audioMixer: import('../audio/audio-mixer.js').AudioMixer, rulerEl: HTMLElement, tracksEl: HTMLElement, scrollEl: HTMLElement, playheadEl: HTMLElement, onSeek: (t: number) => void }} opts
   */
  constructor(opts) {
    this.store = opts.store;
    this.audioMixer = opts.audioMixer;
    this.rulerEl = opts.rulerEl;
    this.tracksEl = opts.tracksEl;
    this.scrollEl = opts.scrollEl;
    this.playheadEl = opts.playheadEl;
    this.onSeek = opts.onSeek || (() => {});
    this.dragState = null;

    this._bindRulerScrub();
    this._bindGlobalDrag();
  }

  _pxPerSec() {
    return this.store.project.ui.zoomPxPerSec || 96;
  }

  _timelineWidthPx() {
    const dur = Math.max(8, this.store.getTotalDuration() + 3);
    return Math.ceil(dur * this._pxPerSec());
  }

  _bindRulerScrub() {
    let scrubbing = false;
    const seekFromEvent = (e) => {
      const rect = this.rulerEl.getBoundingClientRect();
      const x = Math.max(0, e.clientX - rect.left);
      const t = x / this._pxPerSec();
      this.onSeek(t);
    };
    this.rulerEl.addEventListener('pointerdown', (e) => {
      scrubbing = true;
      this.rulerEl.setPointerCapture(e.pointerId);
      seekFromEvent(e);
    });
    this.rulerEl.addEventListener('pointermove', (e) => {
      if (scrubbing) seekFromEvent(e);
    });
    this.rulerEl.addEventListener('pointerup', () => { scrubbing = false; });
    this.rulerEl.addEventListener('pointercancel', () => { scrubbing = false; });
  }

  _bindGlobalDrag() {
    window.addEventListener('pointermove', (e) => {
      if (!this.dragState) return;
      const dx = e.clientX - this.dragState.startX;
      const dt = dx / this._pxPerSec();
      const ds = this.dragState;

      if (ds.type === 'move') {
        this.store.moveClip(ds.clipId, Math.max(0, ds.origStart + dt), false);
      } else if (ds.type === 'trim-left') {
        this.store.trimClip(ds.clipId, 'left', ds.origStart + dt, false);
      } else if (ds.type === 'trim-right') {
        this.store.trimClip(ds.clipId, 'right', ds.origEnd + dt, false);
      }
    });

    window.addEventListener('pointerup', () => {
      this.dragState = null;
    });
  }

  updatePlayhead(timeSec) {
    const x = Math.max(0, timeSec * this._pxPerSec());
    this.playheadEl.style.transform = `translateX(${x.toFixed(1)}px)`;
  }

  render() {
    const pxPerSec = this._pxPerSec();
    const totalW = this._timelineWidthPx();
    const maxSec = Math.ceil(totalW / pxPerSec);

    // Ruler ticks
    this.rulerEl.style.width = `${totalW}px`;
    this.rulerEl.innerHTML = '';
    const step = pxPerSec < 55 ? 2 : 1;
    for (let s = 0; s <= maxSec; s += step) {
      const tick = document.createElement('div');
      tick.className = 'tl-tick';
      tick.style.left = `${s * pxPerSec}px`;
      const mm = String(Math.floor(s / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      tick.innerHTML = `<span>${mm}:${ss}</span>`;
      this.rulerEl.appendChild(tick);
    }

    // Track lanes
    const selectedId = this.store.project.ui.selectedClipId;
    this.tracksEl.innerHTML = '';
    this.tracksEl.style.width = `${totalW}px`;

    for (const track of this.store.project.tracks) {
      const lane = document.createElement('div');
      lane.className = `tl-lane tl-kind-${track.kind}${track.muted ? ' muted' : ''}${track.hidden ? ' hidden-track' : ''}`;
      lane.dataset.trackId = track.id;

      for (const clip of track.clips) {
        const el = document.createElement('div');
        const left = clip.startTime * pxPerSec;
        const width = Math.max(22, clip.duration * pxPerSec);
        el.className = `tl-clip tl-clip-${clip.kind}${clip.id === selectedId ? ' selected' : ''}`;
        el.style.left = `${left.toFixed(1)}px`;
        el.style.width = `${width.toFixed(1)}px`;
        el.dataset.clipId = clip.id;

        if (clip.kind === 'audio') {
          el.style.borderColor = clip.colorTag || '#e11d48';
          const wf = document.createElement('canvas');
          wf.className = 'tl-waveform';
          wf.width = Math.max(40, Math.min(900, Math.round(width)));
          wf.height = 30;
          const peaks = this.audioMixer.getPeaks(clip.assetId) || this.store.getAsset(clip.assetId)?.peaks || [];
          drawWaveformCanvas(wf, peaks, 'rgba(255, 143, 183, 0.85)');
          el.appendChild(wf);
        }

        const label = document.createElement('div');
        label.className = 'tl-clip-label';
        const badges = [];
        if (clip.speed && Math.abs(clip.speed - 1) > 0.01) badges.push(`${clip.speed}×`);
        if (clip.transitionIn && clip.transitionIn !== 'none') badges.push(`⇄${clip.transitionIn[0].toUpperCase()}`);
        if (clip.cutout?.enabled) badges.push('CUT');
        if (clip.aiHistory?.length) badges.push('AI');
        if (clip.muted) badges.push('🔇');
        label.textContent = `${clip.name}${badges.length ? ' · ' + badges.join(' ') : ''}`;
        el.appendChild(label);

        // Trim handles
        const hLeft = document.createElement('div');
        hLeft.className = 'tl-handle left';
        hLeft.title = 'Drag to trim start';
        const hRight = document.createElement('div');
        hRight.className = 'tl-handle right';
        hRight.title = 'Drag to trim end';
        el.appendChild(hLeft);
        el.appendChild(hRight);

        const startDrag = (type, e) => {
          e.stopPropagation();
          this.store.selectClip(clip.id);
          this.store.checkpointUndo();
          this.dragState = {
            type,
            clipId: clip.id,
            startX: e.clientX,
            origStart: clip.startTime,
            origEnd: clip.startTime + clip.duration,
          };
        };

        hLeft.addEventListener('pointerdown', (e) => startDrag('trim-left', e));
        hRight.addEventListener('pointerdown', (e) => startDrag('trim-right', e));
        el.addEventListener('pointerdown', (e) => {
          if (e.target === hLeft || e.target === hRight) return;
          startDrag('move', e);
        });

        lane.appendChild(el);
      }
      this.tracksEl.appendChild(lane);
    }

    this.updatePlayhead(this.store.project.ui.playhead);
  }
}
