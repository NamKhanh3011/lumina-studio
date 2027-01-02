/**
 * Lumina Studio Pro NLE — Direct Canvas Manipulation & Smart Alignment Guides
 * Drag selected Video/Image/Text/Sticker directly inside the Preview Monitor:
 *  - Body drag moves posX / posY with magnetic center snapping (#guide-v / #guide-h)
 *  - Corner handles scale uniformly
 *  - Top handle rotates with magnetic 0° / ±90° / 180° snapping
 *  - Clicking empty viewport outside the box deselects to show Project Settings
 */

export class StageInteractor {
  /**
   * @param {{
   *   viewportEl: HTMLElement,
   *   canvasEl: HTMLCanvasElement,
   *   boxEl: HTMLElement,
   *   guideVEl: HTMLElement,
   *   guideHEl: HTMLElement,
   *   store: import('../timeline/project-store.js').ProjectStore,
   *   isMasking: () => boolean,
   *   onDeselect?: () => void,
   * }} opts
   */
  constructor(opts) {
    this.viewportEl = opts.viewportEl;
    this.canvasEl = opts.canvasEl;
    this.boxEl = opts.boxEl;
    this.guideVEl = opts.guideVEl;
    this.guideHEl = opts.guideHEl;
    this.store = opts.store;
    this.isMasking = opts.isMasking || (() => false);
    this.isPlaying = opts.isPlaying || (() => false);
    this.onDeselect = opts.onDeselect || (() => {});
    this.active = false;
    this.drag = null;

    this._bindEvents();
  }

  hide() {
    this.active = false;
    this.boxEl?.classList.add('hidden');
    this._hideGuides();
  }

  _getEditableClip() {
    const f = this.store.getSelectedClip();
    if (!f || f.track?.locked) return null;
    const c = f.clip;
    if (c.kind === 'video' || c.kind === 'image' || c.kind === 'color' || c.kind === 'text' || c.kind === 'sticker') {
      return c;
    }
    return null;
  }

  _getClipMetrics(clip) {
    if (clip.kind === 'text') {
      const s = clip.style || {};
      return {
        posX: Number(s.xOffset || 0),
        posY: Number(s.yOffset || 0),
        scale: 1.0,
        rotation: 0,
        baseWFrac: 0.44,
        baseHFrac: Math.max(0.10, Number(s.fontSize || 46) / 420),
      };
    }
    const tf = clip.transform || {};
    const isSticker = clip.kind === 'sticker';
    return {
      posX: Number(tf.posX || 0),
      posY: Number(tf.posY || 0),
      scale: Number(tf.scale ?? 1.0),
      rotation: Number(tf.rotation || 0),
      baseWFrac: isSticker ? 0.22 : 0.72,
      baseHFrac: isSticker ? 0.22 : 0.72,
    };
  }

  sync() {
    const clip = this._getEditableClip();
    if (!this.active || this.isPlaying() || !clip || this.isMasking() || !this.boxEl) {
      this.boxEl?.classList.add('hidden');
      this._hideGuides();
      return;
    }
    const vpRect = this.viewportEl.getBoundingClientRect();
    const cvRect = this.canvasEl.getBoundingClientRect();
    if (cvRect.width < 16 || cvRect.height < 16) {
      this.boxEl.classList.add('hidden');
      return;
    }

    const m = this._getClipMetrics(clip);
    const w = cvRect.width * m.baseWFrac * Math.max(0.2, m.scale);
    const h = cvRect.height * m.baseHFrac * Math.max(0.2, m.scale);
    const cx = (cvRect.left - vpRect.left) + cvRect.width * (0.5 + m.posX);
    const cy = (cvRect.top - vpRect.top) + cvRect.height * (0.5 + m.posY);

    this.boxEl.classList.remove('hidden');
    this.boxEl.style.width = `${Math.round(w)}px`;
    this.boxEl.style.height = `${Math.round(h)}px`;
    this.boxEl.style.left = `${cx.toFixed(1)}px`;
    this.boxEl.style.top = `${cy.toFixed(1)}px`;
    this.boxEl.style.transform = `translate(-50%, -50%) rotate(${m.rotation.toFixed(1)}deg)`;
  }

  _hideGuides() {
    this.guideVEl?.classList.add('hidden');
    this.guideHEl?.classList.add('hidden');
  }

  _showGuide(el, show) {
    el?.classList.toggle('hidden', !show);
  }

  _bindEvents() {
    if (!this.boxEl) return;

    this.boxEl.addEventListener('pointerdown', (e) => {
      const clip = this._getEditableClip();
      if (!clip || this.isMasking()) return;
      e.stopPropagation();
      e.preventDefault();

      const cvRect = this.canvasEl.getBoundingClientRect();
      const m = this._getClipMetrics(clip);
      const isCorner = e.target.classList.contains('sel-corner');
      const isRot = e.target.classList.contains('sel-rot-handle');
      const cx = cvRect.left + cvRect.width * (0.5 + m.posX);
      const cy = cvRect.top + cvRect.height * (0.5 + m.posY);

      this.store.checkpointUndo();
      this.drag = {
        mode: isRot ? 'rotate' : isCorner ? 'scale' : 'move',
        clipId: clip.id,
        clipKind: clip.kind,
        startX: e.clientX,
        startY: e.clientY,
        startDist: Math.max(12, Math.hypot(e.clientX - cx, e.clientY - cy)),
        cx,
        cy,
        cvW: Math.max(1, cvRect.width),
        cvH: Math.max(1, cvRect.height),
        origPosX: m.posX,
        origPosY: m.posY,
        origScale: m.scale,
        origRot: m.rotation,
      };
      this.boxEl.setPointerCapture(e.pointerId);
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const d = this.drag;
      if (d.mode === 'move') {
        let nx = d.origPosX + (e.clientX - d.startX) / d.cvW;
        let ny = d.origPosY + (e.clientY - d.startY) / d.cvH;
        const snapX = Math.abs(nx) < 0.022;
        const snapY = Math.abs(ny) < 0.022;
        if (snapX) nx = 0;
        if (snapY) ny = 0;
        this._showGuide(this.guideVEl, snapX);
        this._showGuide(this.guideHEl, snapY);
        nx = Math.max(-0.6, Math.min(0.6, nx));
        ny = Math.max(-0.6, Math.min(0.6, ny));
        this.store.updateClip(d.clipId, (c) => {
          if (c.kind === 'text') {
            c.style.xOffset = Number(nx.toFixed(3));
            c.style.yOffset = Number(ny.toFixed(3));
          } else {
            c.transform.posX = Number(nx.toFixed(3));
            c.transform.posY = Number(ny.toFixed(3));
          }
        });
      } else if (d.mode === 'scale' && d.clipKind !== 'text') {
        const curDist = Math.max(12, Math.hypot(e.clientX - d.cx, e.clientY - d.cy));
        const ns = Math.max(0.2, Math.min(2.5, d.origScale * (curDist / d.startDist)));
        this.store.updateClip(d.clipId, (c) => { c.transform.scale = Number(ns.toFixed(3)); });
      } else if (d.mode === 'rotate' && d.clipKind !== 'text') {
        const ang = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI + 90;
        let deg = ((ang + 180) % 360) - 180;
        for (const snap of [-180, -90, 0, 90, 180]) {
          if (Math.abs(deg - snap) < 3.5) { deg = snap; break; }
        }
        this.store.updateClip(d.clipId, (c) => { c.transform.rotation = Math.round(deg); });
      }
      this.sync();
    });

    const endDrag = () => {
      if (this.drag) {
        this._hideGuides();
        this.drag = null;
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    // Click directly on canvas to reveal transform handles intentionally
    this.canvasEl?.addEventListener('pointerdown', () => {
      if (this.isMasking() || this.isPlaying()) return;
      if (this._getEditableClip()) {
        this.active = true;
        this.sync();
      }
    });

    // Click empty viewport area to hide handles and deselect clip -> Project Settings
    this.viewportEl.addEventListener('pointerdown', (e) => {
      if (this.isMasking()) return;
      if (e.target === this.viewportEl) {
        this.hide();
        this.store.selectClip(null);
        this.onDeselect();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.active) {
        this.hide();
      }
    });
  }
}
