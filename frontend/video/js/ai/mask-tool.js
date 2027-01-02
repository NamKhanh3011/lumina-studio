/**
 * Lumina Studio Pro NLE — Interactive AI Masking Tool & Async Video Inpaint/Cutout Client
 * Supports Brush, Eraser, Undo Stroke, Clear, Click-to-Select Smart Segmentation (`POST /api/ai/segment-point`),
 * and Async Video Object Removal / Cutout jobs with real % progress bar polling.
 */

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Failed to encode blob'));
    fr.readAsDataURL(blob);
  });
}

export class MaskTool {
  /**
   * @param {{ maskCanvas: HTMLCanvasElement, previewCanvas: HTMLCanvasElement, onStatus: (msg: string, kind?: string) => void }} opts
   */
  constructor({ maskCanvas, previewCanvas, onStatus }) {
    this.maskCanvas = maskCanvas;
    this.previewCanvas = previewCanvas;
    this.ctx = maskCanvas.getContext('2d');
    this.onStatus = onStatus || (() => {});
    this.enabled = false;
    this.mode = 'brush'; // 'brush' | 'erase' | 'smart'
    this.brushSize = 32;
    this.drawing = false;
    this.hasStrokes = false;
    this.history = [];
    this._bind();
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    this.maskCanvas.classList.toggle('hidden', !this.enabled);
    this.maskCanvas.classList.toggle('smart-cursor', this.enabled && this.mode === 'smart');
    if (this.enabled) this.syncSize();
  }

  setMode(mode) {
    this.mode = mode;
    this.maskCanvas.classList.toggle('smart-cursor', this.enabled && this.mode === 'smart');
  }

  setBrushSize(px) {
    this.brushSize = Math.max(8, Math.min(110, Number(px) || 32));
  }

  syncSize() {
    const w = this.previewCanvas.width || 640;
    const h = this.previewCanvas.height || 360;
    if (this.maskCanvas.width !== w || this.maskCanvas.height !== h) {
      this.maskCanvas.width = w;
      this.maskCanvas.height = h;
      this.hasStrokes = false;
      this.history = [];
    }
  }

  _pushUndo() {
    try {
      this.history.push(this.ctx.getImageData(0, 0, this.maskCanvas.width, this.maskCanvas.height));
      if (this.history.length > 20) this.history.shift();
    } catch {
      // ignore
    }
  }

  undoStroke() {
    const prev = this.history.pop();
    if (prev) {
      this.ctx.putImageData(prev, 0, 0);
      this.hasStrokes = this._checkHasPixels();
    }
  }

  clear() {
    this.ctx.clearRect(0, 0, this.maskCanvas.width, this.maskCanvas.height);
    this.hasStrokes = false;
    this.history = [];
  }

  _checkHasPixels() {
    const d = this.ctx.getImageData(0, 0, this.maskCanvas.width, this.maskCanvas.height).data;
    for (let i = 3; i < d.length; i += 16) {
      if (d[i] > 20) return true;
    }
    return false;
  }

  _getCanvasCoords(ev) {
    const rect = this.maskCanvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * this.maskCanvas.width,
      y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * this.maskCanvas.height,
      nx: Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width))),
      ny: Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height))),
    };
  }

  _dab(x, y) {
    const ctx = this.ctx;
    ctx.save();
    if (this.mode === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(255, 59, 127, 0.58)';
    }
    ctx.beginPath();
    ctx.arc(x, y, this.brushSize * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (this.mode !== 'erase') this.hasStrokes = true;
  }

  _bind() {
    this.maskCanvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      e.stopPropagation();
      const pt = this._getCanvasCoords(e);
      if (this.mode === 'smart') {
        this.runSmartSelect(pt.nx, pt.ny);
        return;
      }
      this._pushUndo();
      this.drawing = true;
      this.maskCanvas.setPointerCapture(e.pointerId);
      this._dab(pt.x, pt.y);
    });

    this.maskCanvas.addEventListener('pointermove', (e) => {
      if (!this.enabled || !this.drawing || this.mode === 'smart') return;
      const pt = this._getCanvasCoords(e);
      this._dab(pt.x, pt.y);
    });

    const endDraw = () => { this.drawing = false; };
    this.maskCanvas.addEventListener('pointerup', endDraw);
    this.maskCanvas.addEventListener('pointercancel', endDraw);
  }

  async runSmartSelect(nx, ny) {
    this.onStatus('Running Smart Click-to-Select segmentation…', 'info');
    try {
      this._pushUndo();
      const frameDataUrl = this.previewCanvas.toDataURL('image/jpeg', 0.90);
      const res = await fetch('../api/ai/segment-point', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: frameDataUrl, x: nx, y: ny, radius: 0.16 }),
      });
      if (!res.ok) throw new Error(`Smart select failed (${res.status})`);
      const data = await res.json();
      if (!data.mask_png) throw new Error('No mask returned');

      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = data.mask_png;
      });

      // Tint returned white alpha mask in signature ruby
      const off = document.createElement('canvas');
      off.width = this.maskCanvas.width;
      off.height = this.maskCanvas.height;
      const octx = off.getContext('2d');
      octx.drawImage(img, 0, 0, off.width, off.height);
      octx.globalCompositeOperation = 'source-in';
      octx.fillStyle = 'rgba(255, 59, 127, 0.58)';
      octx.fillRect(0, 0, off.width, off.height);

      this.ctx.drawImage(off, 0, 0);
      this.hasStrokes = true;
      this.onStatus(`Smart selected object (${data.area_pct}% frame)!`, 'vip');
    } catch (err) {
      this.onStatus(`Smart Select error: ${err.message}`, 'error');
    }
  }

  exportBinaryMaskDataUrl() {
    const off = document.createElement('canvas');
    off.width = this.maskCanvas.width;
    off.height = this.maskCanvas.height;
    const octx = off.getContext('2d');
    octx.fillStyle = '#000000';
    octx.fillRect(0, 0, off.width, off.height);

    const src = this.ctx.getImageData(0, 0, off.width, off.height).data;
    const dst = octx.getImageData(0, 0, off.width, off.height);
    let count = 0;
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] > 20) {
        dst.data[i] = 255;
        dst.data[i + 1] = 255;
        dst.data[i + 2] = 255;
        dst.data[i + 3] = 255;
        count += 1;
      }
    }
    octx.putImageData(dst, 0, 0);
    return { dataUrl: off.toDataURL('image/png'), count };
  }

  async _pollJob(jobId, onProgress) {
    while (true) {
      await new Promise((r) => setTimeout(r, 450));
      const res = await fetch(`../api/jobs/${encodeURIComponent(jobId)}`);
      if (!res.ok) throw new Error(`Job polling failed (${res.status})`);
      const job = await res.json();
      onProgress?.(job.progress || 0, job.message || 'Processing…');
      if (job.status === 'done') return job;
      if (job.status === 'error') throw new Error(job.error || 'Job failed');
    }
  }

  async _buildVideoPayload(asset, clip) {
    const payload = {
      start_sec: Number(clip.sourceIn || 0),
      end_sec: Number(clip.sourceOut || clip.duration || 4.0),
    };
    if (asset.sampleUrl && !asset.sampleUrl.startsWith('blob:')) {
      payload.sample_url = asset.sampleUrl;
    } else if (asset.file) {
      payload.video_b64 = await blobToBase64(asset.file);
    } else if (asset.url && !asset.url.startsWith('blob:')) {
      payload.sample_url = asset.url;
    } else if (asset.url) {
      const blob = await (await fetch(asset.url)).blob();
      payload.video_b64 = await blobToBase64(blob);
    } else {
      throw new Error('Clip source cannot be sent to AI pipeline.');
    }
    return payload;
  }

  async runVideoInpaint({ asset, clip, maskTimeSec, radius = 9, onProgress }) {
    const { dataUrl, count } = this.exportBinaryMaskDataUrl();
    if (count < 20) throw new Error('Paint or Click-Select an object on the frame first.');
    const payload = await this._buildVideoPayload(asset, clip);
    payload.mask_b64 = dataUrl;
    payload.mask_time_sec = Number(maskTimeSec ?? clip.sourceIn ?? 0);
    payload.radius = radius;

    onProgress?.(2, 'Submitting AI object removal job…');
    const res = await fetch('../api/jobs/video-inpaint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const init = await res.json().catch(() => ({}));
    if (!res.ok || !init.job_id) throw new Error(init.message || `Inpaint submit failed (${res.status})`);
    return this._pollJob(init.job_id, onProgress);
  }

  async runVideoCutout({ asset, clip, bgMode = 'blur', bgColor = '#0e0b16', onProgress }) {
    const payload = await this._buildVideoPayload(asset, clip);
    payload.bg_mode = bgMode;
    payload.bg_color = bgColor;

    onProgress?.(2, 'Submitting AI cutout job…');
    const res = await fetch('../api/jobs/video-cutout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const init = await res.json().catch(() => ({}));
    if (!res.ok || !init.job_id) throw new Error(init.message || `Cutout submit failed (${res.status})`);
    return this._pollJob(init.job_id, onProgress);
  }
}
