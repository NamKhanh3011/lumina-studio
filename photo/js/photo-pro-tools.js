/**
 * Lumina3D — Photo Studio Pro Companion Tools (Phase 2)
 * Adds: Crop/Rotate/Flip/Straighten, Zoom, Hold Before/After,
 * AI Remove/Replace BG, AI Upscale 2x/4x, AI Outpaint 9:16,
 * Text/Watermark Layers, and Direct Save & Send to Shared Media Asset Store -> AI Video Generator!
 */

import { saveAssetToStore, sendToAiVideo } from '../../shared/asset-store.js?v=1';

function initPhotoProTools() {
  const drawer = document.getElementById('photo-pro-dock');
  const toggleBtn = document.getElementById('btn-toggle-pro-dock');
  const canvasEl = document.getElementById('relight-canvas');
  const frameEl = document.getElementById('canvas-frame');
  const statusEl = document.getElementById('pro-photo-status');
  if (!drawer || !canvasEl) return;

  const state = {
    crop: 'original',
    rotateDeg: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    zoom: 1.0,
    layers: [],
    lastSavedAssetId: '',
  };

  function setStatus(msg, isErr = false) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.color = isErr ? '#fca5a5' : '#ff8fb7';
  }

  function applyLiveTransform() {
    if (!frameEl) return;
    const totalRot = state.rotateDeg + state.straighten;
    const sx = state.flipH ? -state.zoom : state.zoom;
    const sy = state.flipV ? -state.zoom : state.zoom;
    canvasEl.style.transform = `scale(${sx.toFixed(2)}, ${sy.toFixed(2)}) rotate(${totalRot}deg)`;
    canvasEl.style.transition = 'transform 120ms ease';
    renderLayerPreview();
  }

  function renderLayerPreview() {
    const host = document.getElementById('pro-layer-preview-overlay');
    if (!host) return;
    host.innerHTML = '';
    for (const l of state.layers) {
      const span = document.createElement('div');
      span.className = 'pro-layer-item';
      span.textContent = l.text;
      span.style.color = l.color;
      span.style.fontSize = `${Math.max(12, l.size * 0.48)}px`;
      span.style.top = `${l.yPct}%`;
      span.style.left = '50%';
      host.appendChild(span);
    }
  }

  function renderLayerList() {
    const list = document.getElementById('pro-layer-list');
    if (!list) return;
    if (!state.layers.length) {
      list.innerHTML = '<div class="pro-empty">No layers yet — add text or watermark above.</div>';
      return;
    }
    list.innerHTML = '';
    state.layers.forEach((l, idx) => {
      const row = document.createElement('div');
      row.className = 'pro-layer-row';
      row.innerHTML = `<span>${l.text}</span><div><button type="button" data-up="${idx}">↑</button><button type="button" data-del="${idx}">✕</button></div>`;
      row.querySelector('[data-up]').addEventListener('click', () => {
        if (idx > 0) {
          const tmp = state.layers[idx - 1];
          state.layers[idx - 1] = state.layers[idx];
          state.layers[idx] = tmp;
          renderLayerList();
          renderLayerPreview();
        }
      });
      row.querySelector('[data-del]').addEventListener('click', () => {
        state.layers.splice(idx, 1);
        renderLayerList();
        renderLayerPreview();
      });
      list.appendChild(row);
    });
  }

  /**
   * Render final composite Canvas (current WebGL2 frame + crop + rotate/flip + layers).
   */
  function buildCompositeCanvas() {
    const srcW = canvasEl.width || 960;
    const srcH = canvasEl.height || 720;
    const ratios = { '9:16': 9 / 16, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5 };
    const ratio = ratios[state.crop] || (srcW / Math.max(1, srcH));
    let outW = srcW;
    let outH = srcH;
    if (ratios[state.crop]) {
      if (srcW / srcH > ratio) {
        outH = srcH;
        outW = Math.round(outH * ratio);
      } else {
        outW = srcW;
        outH = Math.round(outW / ratio);
      }
    }
    const swapped = Math.abs(state.rotateDeg % 180) === 90;
    const finalW = swapped ? outH : outW;
    const finalH = swapped ? outW : outH;

    const out = document.createElement('canvas');
    out.width = finalW;
    out.height = finalH;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, finalW, finalH);

    ctx.save();
    ctx.translate(finalW / 2, finalH / 2);
    ctx.rotate(((state.rotateDeg + state.straighten) * Math.PI) / 180);
    ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);

    const drawSc = Math.max(outW / srcW, outH / srcH);
    ctx.drawImage(canvasEl, -(srcW * drawSc) / 2, -(srcH * drawSc) / 2, srcW * drawSc, srcH * drawSc);
    ctx.restore();

    for (const l of state.layers) {
      ctx.save();
      const fs = Math.max(18, Math.round((l.size / 720) * finalH));
      ctx.font = `800 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 10;
      ctx.lineWidth = Math.max(2, fs * 0.08);
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      const y = (l.yPct / 100) * finalH;
      ctx.strokeText(l.text, finalW / 2, y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, finalW / 2, y);
      ctx.restore();
    }
    return out;
  }

  async function applyAiResultToCanvas(dataUrl, label) {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = dataUrl;
    });
    const preview = document.getElementById('pro-ai-result-img');
    if (preview) {
      preview.src = dataUrl;
      preview.classList.remove('hidden');
    }
    const app = window.__luminaApp;
    if (app && typeof app.loadImageObject === 'function') {
      await app.loadImageObject(img, label);
      setStatus(`Applied ${label} (${img.naturalWidth}×${img.naturalHeight}) to canvas — Undo ready!`);
    } else {
      const blob = await (await fetch(dataUrl)).blob();
      const saved = await saveAssetToStore({
        blob,
        name: `${label}.png`,
        kind: 'image',
        sourceModule: 'photo',
        metadata: { width: img.naturalWidth, height: img.naturalHeight },
      });
      state.lastSavedAssetId = saved.id;
      setStatus(`Saved AI result (${img.naturalWidth}×${img.naturalHeight}) to Asset Store!`);
    }
  }

  async function runPhotoAiOp(endpoint, payload, label) {
    setStatus(`Running ${label}…`);
    try {
      const comp = buildCompositeCanvas();
      const imageB64 = comp.toDataURL('image/jpeg', 0.92);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: imageB64, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.result_image) throw new Error(data.message || `HTTP ${res.status}`);
      await applyAiResultToCanvas(data.result_image, label);
    } catch (err) {
      setStatus(`${label} error: ${err.message}`, true);
    }
  }

  // Toggle Pro Dock drawer
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      drawer.classList.toggle('open');
      toggleBtn.classList.toggle('active', drawer.classList.contains('open'));
    });
  }
  document.getElementById('btn-close-pro-dock')?.addEventListener('click', () => {
    drawer.classList.remove('open');
    toggleBtn?.classList.remove('active');
  });

  // Quick Pro Controls: Hold Before/After, Undo/Redo, Editorial Demo & Look Intensity
  const holdBaBtn = document.getElementById('btn-pro-hold-ba');
  if (holdBaBtn) {
    const startHold = () => window.__luminaApp?.setHoldBefore?.(true);
    const endHold = () => window.__luminaApp?.setHoldBefore?.(false);
    holdBaBtn.addEventListener('pointerdown', startHold);
    holdBaBtn.addEventListener('pointerup', endHold);
    holdBaBtn.addEventListener('pointerleave', endHold);
    holdBaBtn.addEventListener('pointercancel', endHold);
  }
  document.getElementById('btn-pro-undo')?.addEventListener('click', () => window.__luminaApp?.undoImageEdit?.());
  document.getElementById('btn-pro-redo')?.addEventListener('click', () => window.__luminaApp?.redoImageEdit?.());
  document.getElementById('btn-pro-load-demo')?.addEventListener('click', () => {
    window.__luminaApp?.loadProDemoLook?.();
    if (!state.layers.some((l) => l.text === 'LUMINA EDITORIAL')) {
      state.layers.push({ text: 'LUMINA EDITORIAL', color: '#ffe6c4', size: 46, yPct: 84 });
      renderLayerList();
      renderLayerPreview();
    }
    setStatus('Loaded Flagship Editorial Demo! Press & hold "Hold B/A" to compare.');
  });
  document.getElementById('sl-pro-intensity')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    const out = document.getElementById('out-pro-intensity');
    if (out) out.textContent = `${Math.round(val * 100)}%`;
    window.__luminaApp?.applyPresetIntensity?.(val);
  });

  // Crop, Rotate, Flip, Straighten, Zoom
  document.getElementById('pro-crop-select')?.addEventListener('change', (e) => {
    state.crop = e.target.value;
    setStatus(`Crop ratio set to ${state.crop.toUpperCase()}`);
  });
  document.getElementById('btn-pro-rot-l')?.addEventListener('click', () => { state.rotateDeg -= 90; applyLiveTransform(); });
  document.getElementById('btn-pro-rot-r')?.addEventListener('click', () => { state.rotateDeg += 90; applyLiveTransform(); });
  document.getElementById('btn-pro-flip-h')?.addEventListener('click', () => { state.flipH = !state.flipH; applyLiveTransform(); });
  document.getElementById('btn-pro-flip-v')?.addEventListener('click', () => { state.flipV = !state.flipV; applyLiveTransform(); });
  document.getElementById('sl-pro-straighten')?.addEventListener('input', (e) => {
    state.straighten = Number(e.target.value);
    const out = document.getElementById('out-pro-straighten');
    if (out) out.textContent = `${state.straighten}°`;
    applyLiveTransform();
  });
  document.getElementById('sl-pro-zoom')?.addEventListener('input', (e) => {
    state.zoom = Number(e.target.value);
    const out = document.getElementById('out-pro-zoom');
    if (out) out.textContent = `${Math.round(state.zoom * 100)}%`;
    applyLiveTransform();
  });
  document.getElementById('btn-pro-reset-tf')?.addEventListener('click', () => {
    state.rotateDeg = 0; state.straighten = 0; state.flipH = false; state.flipV = false; state.zoom = 1; state.crop = 'original';
    document.getElementById('sl-pro-straighten').value = '0';
    document.getElementById('out-pro-straighten').textContent = '0°';
    document.getElementById('sl-pro-zoom').value = '1';
    document.getElementById('out-pro-zoom').textContent = '100%';
    document.getElementById('pro-crop-select').value = 'original';
    applyLiveTransform();
  });

  // Layers
  document.getElementById('btn-pro-add-text')?.addEventListener('click', () => {
    const txt = (document.getElementById('pro-layer-text')?.value || '').trim() || 'Lumina Studio';
    const color = document.getElementById('pro-layer-color')?.value || '#ffffff';
    const size = Number(document.getElementById('pro-layer-size')?.value || 52);
    const yPct = Number(document.getElementById('pro-layer-y')?.value || 82);
    state.layers.push({ text: txt, color, size, yPct });
    renderLayerList();
    renderLayerPreview();
    setStatus(`Added layer "${txt}"`);
  });
  document.getElementById('btn-pro-add-watermark')?.addEventListener('click', () => {
    state.layers.push({ text: '© LUMINA STUDIO', color: 'rgba(255,255,255,0.72)', size: 28, yPct: 92 });
    renderLayerList();
    renderLayerPreview();
    setStatus('Added watermark layer');
  });

  // AI Photo Ops
  document.getElementById('btn-pro-remove-bg')?.addEventListener('click', () => {
    const bgMode = document.getElementById('pro-bg-mode')?.value || 'transparent';
    const bgColor = document.getElementById('pro-bg-color')?.value || '#0e0b16';
    runPhotoAiOp('../api/photo/remove-bg', { bg_mode: bgMode, bg_color: bgColor }, 'BG Remove');
  });
  document.getElementById('btn-pro-upscale-2x')?.addEventListener('click', () => {
    runPhotoAiOp('../api/photo/upscale', { scale: 2 }, 'Upscale 2x');
  });
  document.getElementById('btn-pro-upscale-4x')?.addEventListener('click', () => {
    runPhotoAiOp('../api/photo/upscale', { scale: 4 }, 'Upscale 4x');
  });
  document.getElementById('btn-pro-outpaint-916')?.addEventListener('click', () => {
    runPhotoAiOp('../api/photo/outpaint', { target_aspect: '9:16' }, 'Outpaint 9:16');
  });

  // Save to Shared Asset Store + Send to AI Video Generator
  async function saveCurrentPhoto(redirectToAiVideo = false) {
    setStatus('Saving composite image to Shared Asset Store…');
    try {
      const comp = buildCompositeCanvas();
      const fmt = document.getElementById('pro-save-fmt')?.value || 'png';
      const mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
      const blob = await new Promise((resolve) => comp.toBlob((b) => resolve(b), mime, 0.94));
      if (!blob) throw new Error('Failed to export image blob');
      const asset = await saveAssetToStore({
        blob,
        name: `photo-pro-${state.crop}-${comp.width}x${comp.height}.${fmt}`,
        kind: 'image',
        sourceModule: 'photo',
        metadata: { width: comp.width, height: comp.height, aspect: state.crop },
      });
      state.lastSavedAssetId = asset.id;
      setStatus(`Saved ${comp.width}×${comp.height} (${asset.id}) to Asset Library!`);
      if (redirectToAiVideo) {
        sendToAiVideo({ imageId: asset.id, mode: 'talking' });
      }
    } catch (err) {
      setStatus(`Save error: ${err.message}`, true);
    }
  }

  document.getElementById('btn-pro-save-asset')?.addEventListener('click', () => saveCurrentPhoto(false));
  document.getElementById('btn-pro-send-ai')?.addEventListener('click', () => saveCurrentPhoto(true));
  renderLayerList();
}

window.addEventListener('DOMContentLoaded', initPhotoProTools);
