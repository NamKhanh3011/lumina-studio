/**
 * Lumina Studio Pro NLE — Flagship Multi-Track Timeline UI (v3.0)
 * Dynamic Track Headers (Mute/Solo/Hide/Lock + Add Video/Audio Track),
 * Magnetic Snapping with vertical guide, Markers, [+] Transition Seam buttons,
 * inline "+ Add Clip", Filmstrip ticks, Audio Waveforms + Volume Line,
 * HTML5 Drag & Drop from Left Insertion Dock, and Right-Click Context Menu.
 */

function drawWaveformCanvas(canvas, peaks, color = 'rgba(20, 184, 166, 0.88)', vol = 1.0) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!peaks || !peaks.length) return;
  const bars = Math.min(peaks.length, Math.max(12, Math.floor(w / 3)));
  const step = w / bars;
  const mid = h * 0.54;
  ctx.fillStyle = color;
  for (let i = 0; i < bars; i++) {
    const pIdx = Math.floor((i / bars) * peaks.length);
    const amp = Math.max(0.06, (peaks[pIdx] || 0) * Math.min(1.4, vol));
    const barH = Math.max(2, amp * (h - 8));
    ctx.fillRect(i * step, mid - barH / 2, Math.max(1.5, step * 0.6), barH);
  }
  // Subtle horizontal volume guide line
  const volY = Math.max(4, Math.min(h - 4, h - (Math.min(2, vol) / 2) * (h - 8) - 4));
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(0, volY, w, 1);
}

export class TimelineUI {
  constructor(opts) {
    this.store = opts.store;
    this.audioMixer = opts.audioMixer;
    this.headersEl = opts.headersEl;
    this.rulerEl = opts.rulerEl;
    this.tracksEl = opts.tracksEl;
    this.scrollEl = opts.scrollEl;
    this.playheadEl = opts.playheadEl;
    this.snapGuideEl = opts.snapGuideEl;
    this.onSeek = opts.onSeek || (() => {});
    this.onContextMenu = opts.onContextMenu || (() => {});
    this.onTransitionClick = opts.onTransitionClick || (() => {});
    this.onInlineAddClip = opts.onInlineAddClip || (() => {});
    this.onDropItem = opts.onDropItem || (() => {});
    this.dragState = null;

    this._bindRulerScrub();
    this._bindGlobalDrag();
  }

  _pxPerSec() {
    return this.store.project.ui.zoomPxPerSec || 96;
  }

  _timelineWidthPx() {
    const dur = Math.max(10, this.store.getTotalDuration() + 5);
    return Math.ceil(dur * this._pxPerSec());
  }

  fitToScreen() {
    const viewW = Math.max(300, (this.scrollEl?.clientWidth || 720) - 40);
    const dur = Math.max(2, this.store.getTotalDuration());
    this.store.setZoom(viewW / dur);
  }

  _snapTime(rawSec, excludeClipId) {
    if (!this.store.project.ui.snapEnabled) {
      this._hideSnapGuide();
      return Math.max(0, rawSec);
    }
    const pxTol = 10;
    const secTol = pxTol / this._pxPerSec();
    const candidates = [0, this.store.project.ui.playhead];
    for (const m of this.store.project.markers || []) candidates.push(m.time);
    for (const tr of this.store.project.tracks) {
      for (const c of tr.clips) {
        if (c.id === excludeClipId) continue;
        candidates.push(c.startTime, c.startTime + c.duration);
      }
    }
    let best = rawSec;
    let bestDist = secTol;
    let snapped = false;
    for (const cand of candidates) {
      const d = Math.abs(rawSec - cand);
      if (d < bestDist) {
        bestDist = d;
        best = cand;
        snapped = true;
      }
    }
    if (snapped && this.snapGuideEl) {
      this.snapGuideEl.classList.remove('hidden');
      this.snapGuideEl.style.transform = `translateX(${(best * this._pxPerSec()).toFixed(1)}px)`;
    } else {
      this._hideSnapGuide();
    }
    return Math.max(0, best);
  }

  _hideSnapGuide() {
    this.snapGuideEl?.classList.add('hidden');
  }

  _bindRulerScrub() {
    let scrubbing = false;
    const seekFromEvent = (e) => {
      const rect = this.rulerEl.getBoundingClientRect();
      const x = Math.max(0, e.clientX - rect.left);
      this.onSeek(x / this._pxPerSec());
    };
    this.rulerEl.addEventListener('pointerdown', (e) => {
      if (e.target.closest?.('.tl-marker')) return;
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
        const snapped = this._snapTime(ds.origStart + dt, ds.clipId);
        this.store.moveClip(ds.clipId, snapped, false);
      } else if (ds.type === 'trim-left') {
        const snapped = this._snapTime(ds.origStart + dt, ds.clipId);
        this.store.trimClip(ds.clipId, 'left', snapped, false);
      } else if (ds.type === 'trim-right') {
        const snapped = this._snapTime(ds.origEnd + dt, ds.clipId);
        this.store.trimClip(ds.clipId, 'right', snapped, false);
      }
    });

    window.addEventListener('pointerup', () => {
      if (this.dragState) this._hideSnapGuide();
      this.dragState = null;
    });
  }

  updatePlayhead(timeSec) {
    const x = Math.max(0, timeSec * this._pxPerSec());
    this.playheadEl.style.transform = `translateX(${x.toFixed(1)}px)`;
  }

  _renderHeaders() {
    if (!this.headersEl) return;
    this.headersEl.innerHTML = '';

    const corner = document.createElement('div');
    corner.className = 'tl-ruler-corner';
    corner.textContent = 'TRACKS';
    this.headersEl.appendChild(corner);

    const iconMap = { video: '▣', audio: '♫', text: 'T', effect: '✦' };

    for (const track of this.store.project.tracks) {
      const hdr = document.createElement('div');
      hdr.className = `tl-track-hdr kind-${track.kind}${track.locked ? ' locked' : ''}`;
      const btns = [];
      if (track.kind === 'audio') {
        btns.push(`<button class="hdr-btn ${track.muted ? 'on' : ''}" data-act="mute" title="Mute">M</button>`);
        btns.push(`<button class="hdr-btn solo ${track.solo ? 'on' : ''}" data-act="solo" title="Solo">S</button>`);
      } else {
        btns.push(`<button class="hdr-btn ${track.hidden ? 'on' : ''}" data-act="hide" title="Hide/Show">${track.hidden ? '◌' : '◉'}</button>`);
      }
      btns.push(`<button class="hdr-btn lock ${track.locked ? 'on' : ''}" data-act="lock" title="Lock Track">${track.locked ? '🔒' : '🔓'}</button>`);

      hdr.innerHTML = `<span class="hdr-name"><i class="hdr-ico">${iconMap[track.kind] || '•'}</i>${track.label}</span><div class="hdr-btns">${btns.join('')}</div>`;
      hdr.querySelector('[data-act="mute"]')?.addEventListener('click', () => this.store.toggleTrackMute(track.id));
      hdr.querySelector('[data-act="solo"]')?.addEventListener('click', () => this.store.toggleTrackSolo(track.id));
      hdr.querySelector('[data-act="hide"]')?.addEventListener('click', () => this.store.toggleTrackHidden(track.id));
      hdr.querySelector('[data-act="lock"]')?.addEventListener('click', () => this.store.toggleTrackLock(track.id));
      this.headersEl.appendChild(hdr);
    }

    const addBar = document.createElement('div');
    addBar.className = 'tl-add-track-row';
    addBar.innerHTML = `<button type="button" data-add="video" title="Add Video Track">+V</button><button type="button" data-add="audio" title="Add Audio Track">+A</button>`;
    addBar.querySelector('[data-add="video"]').addEventListener('click', () => this.store.addTrack('video'));
    addBar.querySelector('[data-add="audio"]').addEventListener('click', () => this.store.addTrack('audio'));
    this.headersEl.appendChild(addBar);
  }

  render() {
    this._renderHeaders();
    const pxPerSec = this._pxPerSec();
    const totalW = this._timelineWidthPx();
    const maxSec = Math.ceil(totalW / pxPerSec);

    // Ruler ticks + Markers
    this.rulerEl.style.width = `${totalW}px`;
    this.rulerEl.innerHTML = '';
    const step = pxPerSec < 50 ? 2 : 1;
    for (let s = 0; s <= maxSec; s += step) {
      const tick = document.createElement('div');
      tick.className = 'tl-tick';
      tick.style.left = `${s * pxPerSec}px`;
      const mm = String(Math.floor(s / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      tick.innerHTML = `<span>${mm}:${ss}</span>`;
      this.rulerEl.appendChild(tick);
    }
    for (const m of this.store.project.markers || []) {
      const mk = document.createElement('div');
      mk.className = 'tl-marker';
      mk.style.left = `${m.time * pxPerSec}px`;
      mk.title = `${m.label} (${m.time.toFixed(1)}s) — Click to seek, Double-click to delete`;
      mk.textContent = m.label;
      mk.addEventListener('click', (e) => { e.stopPropagation(); this.onSeek(m.time); });
      mk.addEventListener('dblclick', (e) => { e.stopPropagation(); this.store.removeMarker(m.id); });
      this.rulerEl.appendChild(mk);
    }

    // Track lanes
    const selectedId = this.store.project.ui.selectedClipId;
    this.tracksEl.innerHTML = '';
    this.tracksEl.style.width = `${totalW}px`;

    for (const track of this.store.project.tracks) {
      const lane = document.createElement('div');
      lane.className = `tl-lane tl-kind-${track.kind}${track.muted ? ' muted' : ''}${track.hidden ? ' hidden-track' : ''}${track.locked ? ' locked-track' : ''}`;
      lane.dataset.trackId = track.id;

      // Drag & Drop from Left Insertion Dock
      lane.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types?.includes('application/lumina-item')) return;
        e.preventDefault();
        lane.classList.add('drop-target');
      });
      lane.addEventListener('dragleave', () => lane.classList.remove('drop-target'));
      lane.addEventListener('drop', (e) => {
        lane.classList.remove('drop-target');
        const raw = e.dataTransfer?.getData('application/lumina-item');
        if (!raw) return;
        e.preventDefault();
        const rect = lane.getBoundingClientRect();
        const dropTime = Math.max(0, (e.clientX - rect.left) / pxPerSec);
        try {
          const payload = JSON.parse(raw);
          this.onDropItem(payload, track, dropTime);
        } catch { /* ignore */ }
      });

      for (let i = 0; i < track.clips.length; i++) {
        const clip = track.clips[i];
        const el = document.createElement('div');
        const left = clip.startTime * pxPerSec;
        const width = Math.max(24, clip.duration * pxPerSec);
        el.className = `tl-clip tl-clip-${clip.kind}${clip.id === selectedId ? ' selected' : ''}`;
        el.style.left = `${left.toFixed(1)}px`;
        el.style.width = `${width.toFixed(1)}px`;
        el.dataset.clipId = clip.id;

        if (clip.kind === 'color') {
          el.style.background = clip.bgColor || '#0f172a';
        } else if (clip.kind === 'video' || clip.kind === 'image') {
          const asset = this.store.getAsset(clip.assetId);
          const thumbs = Array.isArray(asset?.thumbs) && asset.thumbs.length
            ? asset.thumbs
            : (clip.kind === 'image' && asset?.url ? [asset.url] : []);
          const strips = Math.min(18, Math.max(2, Math.floor(width / 44)));
          const fs = document.createElement('div');
          fs.className = 'tl-filmstrip';
          fs.style.gridTemplateColumns = `repeat(${strips}, 1fr)`;
          if (thumbs.length) {
            const tiles = [];
            for (let ti = 0; ti < strips; ti++) {
              const src = thumbs[Math.min(thumbs.length - 1, Math.floor((ti / strips) * thumbs.length))];
              tiles.push(`<img src="${src}" alt="" loading="lazy">`);
            }
            fs.innerHTML = tiles.join('');
          } else {
            fs.innerHTML = '<span></span>'.repeat(strips);
          }
          el.appendChild(fs);
        } else if (clip.kind === 'audio') {
          const wf = document.createElement('canvas');
          wf.className = 'tl-waveform';
          wf.width = Math.max(40, Math.min(1000, Math.round(width)));
          wf.height = 34;
          const peaks = this.audioMixer.getPeaks(clip.assetId) || this.store.getAsset(clip.assetId)?.peaks || [];
          drawWaveformCanvas(wf, peaks, 'rgba(45, 212, 191, 0.88)', Number(clip.volume ?? 1));
          el.appendChild(wf);
        }

        const badges = [];
        if (clip.speed && Math.abs(clip.speed - 1) > 0.01) badges.push(`${clip.speed}×`);
        if (clip.cutout?.enabled) badges.push('CUT');
        if (clip.aiHistory?.length) badges.push('AI');
        if (clip.muted && clip.kind === 'audio') badges.push('M');
        const label = document.createElement('div');
        label.className = 'tl-clip-label';
        label.textContent = `${clip.name} ${clip.duration.toFixed(1)}s${badges.length ? ' · ' + badges.join(' ') : ''}`;
        el.appendChild(label);

        // Diamond keyframe markers along the bottom of the clip
        if (clip.keyframes && typeof clip.keyframes === 'object') {
          const times = new Set();
          for (const list of Object.values(clip.keyframes)) {
            if (Array.isArray(list)) for (const kf of list) times.add(Number(kf.t).toFixed(2));
          }
          for (const tStr of times) {
            const dot = document.createElement('span');
            dot.className = 'tl-kf-dot';
            dot.style.left = `${(Number(tStr) * pxPerSec).toFixed(1)}px`;
            dot.title = `Keyframe @ ${tStr}s`;
            el.appendChild(dot);
          }
        }

        const hLeft = document.createElement('div');
        hLeft.className = 'tl-handle left';
        const hRight = document.createElement('div');
        hRight.className = 'tl-handle right';
        el.appendChild(hLeft);
        el.appendChild(hRight);

        const startDrag = (type, e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          this.store.selectClip(clip.id);
          if (track.locked) return;
          if (this.store.project.ui.toolMode === 'split' && type === 'move') {
            const rect = lane.getBoundingClientRect();
            this.onSeek(Math.max(0, (e.clientX - rect.left) / pxPerSec));
            this.store.splitClipAtPlayhead(clip.id);
            return;
          }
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
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.store.selectClip(clip.id);
          this.onContextMenu(e.clientX, e.clientY, clip, track);
        });

        lane.appendChild(el);

        // Seam [+] Transition button between adjacent video/image clips
        if (track.kind === 'video' && i > 0) {
          const prev = track.clips[i - 1];
          const gap = clip.startTime - (prev.startTime + prev.duration);
          if (Math.abs(gap) < 0.25) {
            const tb = document.createElement('button');
            tb.type = 'button';
            const hasTr = clip.transitionIn && clip.transitionIn !== 'none';
            tb.className = `tl-trans-btn${hasTr ? ' active' : ''}`;
            tb.style.left = `${(clip.startTime * pxPerSec).toFixed(1)}px`;
            tb.title = hasTr ? `Transition: ${clip.transitionIn} (${clip.transitionDuration || 0.5}s)` : 'Add Transition';
            tb.textContent = hasTr ? '⇄' : '+';
            tb.addEventListener('click', (e) => {
              e.stopPropagation();
              this.onTransitionClick(e.clientX, e.clientY, clip);
            });
            lane.appendChild(tb);
          }
        }
      }

      // Inline "+ Add Clip" button right after the end of V1 Main
      if (track.id === 'video_main') {
        const endX = (track.clips.length ? Math.max(...track.clips.map((c) => c.startTime + c.duration)) : 0) * pxPerSec + 8;
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'tl-inline-add';
        addBtn.style.left = `${endX.toFixed(1)}px`;
        addBtn.textContent = '+ Add Clip';
        addBtn.addEventListener('click', () => this.onInlineAddClip());
        lane.appendChild(addBtn);
      }

      this.tracksEl.appendChild(lane);
    }

    this.updatePlayhead(this.store.project.ui.playhead);
  }
}
