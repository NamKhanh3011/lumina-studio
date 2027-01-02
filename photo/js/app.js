/**
 * Lumina3D — Main Darkroom Studio Controller
 * Wires DOM controls, drag-and-drop uploads, /api/samples auto-loading,
 * /api/analyze-depth normal/depth textures, real-time WebGL2 shader updates, and exports.
 */

import { WebGLRelightEngine } from './webgl-relight.js?v=5';
import { StageOverlayController } from './split-view.js?v=5';
import { CheckoutManager } from './checkout.js?v=5';
import {
  VIRAL_PRESETS,
  SOCIAL_TEMPLATES,
  SOCIAL_FRAMES,
  PHOTO_MP_PRESETS,
  computeExactDimensions,
  drawSocialFrameOnCanvas,
} from '../../shared/presets.js?v=1';
import { initI18n } from '../../shared/i18n.js?v=1';

const LIGHTING_RIGS = {
  golden_hour: {
    name: 'Golden Hour',
    color: '#ffb464',
    x: 0.28,
    y: 0.24,
    z: 0.45,
    intensity: 0.85,
    ambient_dim: 0.35,
  },
  neon_cyber: {
    name: 'Cyberpunk Neon',
    color: '#ff2a85',
    x: 0.16,
    y: 0.32,
    z: 0.38,
    intensity: 1.05,
    ambient_dim: 0.55,
  },
  rembrandt_soft: {
    name: 'Rembrandt Studio',
    color: '#ffe6c4',
    x: 0.3,
    y: 0.22,
    z: 0.62,
    intensity: 0.78,
    ambient_dim: 0.46,
  },
  moonlight_cool: {
    name: 'Cool Moonlight',
    color: '#78a6ff',
    x: 0.72,
    y: 0.2,
    z: 0.52,
    intensity: 0.88,
    ambient_dim: 0.52,
  },
  sunset_rim: {
    name: 'Sunset Rim',
    color: '#ff6e42',
    x: 0.78,
    y: 0.28,
    z: 0.36,
    intensity: 0.96,
    ambient_dim: 0.42,
  },
};

const FREE_DEFAULTS = {
  shadow_lift: 0.65,
  denoise: 0.5,
  clarity: 0.25,
  warmth: 0.0,
  contrast: 0.15,
  ocr_crisp: 0.0,
};

const VIP_DEFAULTS = {
  rig_id: 'golden_hour',
  light_x: 0.28,
  light_y: 0.24,
  light_z: 0.45,
  light_intensity: 0.85,
  light_color: '#ffb464',
  ambient_dim: 0.35,
  bokeh_blur: 0.5,
  focal_depth: 0.78,
  film_lut: 'none',
};

function bokehToApertureLabel(blurVal) {
  const b = Math.max(0, Math.min(1, Number(blurVal)));
  const f = 16 * Math.pow(1.4 / 16, b);
  return f >= 10 ? `f/${Math.round(f)}` : `f/${f.toFixed(1)}`;
}

function formatSigned(val) {
  const n = Number(val);
  if (Math.abs(n) < 0.005) return '0.00';
  return (n > 0 ? '+' : '') + n.toFixed(2);
}

function updateSliderFill(inputEl) {
  const min = parseFloat(inputEl.min || '0');
  const max = parseFloat(inputEl.max || '1');
  const val = parseFloat(inputEl.value || '0');
  const pct = ((val - min) / Math.max(1e-6, max - min)) * 100;
  inputEl.style.setProperty('--pct', `${pct.toFixed(1)}%`);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function showToast(message, kind = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  const text = document.createElement('span');
  text.textContent = message;
  el.append(dot, text);
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 220ms ease';
    setTimeout(() => el.remove(), 240);
  }, 3600);
}

async function normalizeBlobForUpload(blob) {
  const type = (blob.type || '').toLowerCase();
  if (type === 'image/jpeg' || type === 'image/png') {
    return { bytes: blob, contentType: type };
  }
  // Convert webp or untyped blobs to clean JPEG bytes
  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImage(objUrl);
    const off = document.createElement('canvas');
    off.width = img.naturalWidth || img.width;
    off.height = img.naturalHeight || img.height;
    const ctx = off.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const jpegBlob = await new Promise((resolve) =>
      off.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
    );
    return { bytes: jpegBlob || blob, contentType: 'image/jpeg' };
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

class LuminaApp {
  constructor() {
    this.canvas = document.getElementById('relight-canvas');
    this.frameEl = document.getElementById('canvas-frame');
    this.stageEl = document.getElementById('viewport-stage');
    this.statusEl = document.getElementById('stage-status');
    this.statusTextEl = document.getElementById('stage-status-text');
    this.dropOverlayEl = document.getElementById('drop-overlay');

    this.currentImageBlob = null;
    this.currentContentType = 'image/jpeg';
    this.currentBasename = 'lumina3d-photo';
    this.currentViewMode = 'split';
    this.analyzeSeq = 0;
    this._imgUndoStack = [];
    this._imgRedoStack = [];
    this._preHoldView = null;

    // OCR / Loupe / Social / MP / Format / AI Face Fix state
    this.socialTemplate = 'original';
    this.frameStyle = 'none';
    this.mpPreset = 'auto';
    this.customW = 1080;
    this.customH = 1350;
    this.exportFormat = 'jpg';
    this.exportQuality = 95;
    this.loupeEnabled = false;
    this.safeGridEnabled = false;
    this.faceRefBlob = null;
    this.preFaceFixBlob = null;
    this.faceState = { blend: 0.92, color: 0.85, feather: 0.35, scale: 1.0 };

    this.state = {
      ...FREE_DEFAULTS,
      ...VIP_DEFAULTS,
      split_x: 0.5,
      view_mode: 0,
    };

    this.engine = new WebGLRelightEngine(this.canvas, { preserveDrawingBuffer: true });
    document.getElementById('engine-badge').textContent = this.engine.getEngineLabel();

    this.overlay = new StageOverlayController({
      frameEl: this.frameEl,
      splitOverlayEl: document.getElementById('split-overlay'),
      splitLineEl: document.getElementById('split-line'),
      orbEl: document.getElementById('light-orb'),
      orbSecondaryEl: document.getElementById('light-orb-secondary'),
      orbLabelEl: document.getElementById('light-orb-label'),
      tagLeftEl: document.getElementById('tag-left'),
      tagRightEl: document.getElementById('tag-right'),
      onSplitChange: (x) => {
        this.state.split_x = x;
        if (this.currentViewMode === 'split') {
          this.engine.updateParams({ split_x: x });
        }
      },
      onOrbMove: (x, y) => {
        this.state.light_x = x;
        this.state.light_y = y;
        this.engine.updateParams({ light_x: x, light_y: y });
      },
    });

    this.checkout = new CheckoutManager({
      vipBadgeEl: document.getElementById('vip-badge'),
      vipBadgeTextEl: document.getElementById('vip-badge-text'),
      exportVipBtnEl: document.getElementById('btn-export-vip'),
      exportVipTextEl: document.getElementById('btn-export-vip-text'),
      checkoutModalEl: document.getElementById('checkout-modal'),
      checkoutFormEl: document.getElementById('checkout-form'),
      checkoutEmailEl: document.getElementById('checkout-email'),
      checkoutSubmitEl: document.getElementById('btn-checkout-submit'),
      closeCheckoutEl: document.getElementById('btn-close-checkout'),
      statsModalEl: document.getElementById('stats-modal'),
      openStatsEl: document.getElementById('btn-stats'),
      closeStatsEl: document.getElementById('btn-close-stats'),
      refreshStatsEl: document.getElementById('btn-refresh-stats'),
      onToast: showToast,
    });

    this._bindControls();
    this._bindOcrSocialAndFaceTools();
    this._bindUploadAndDragDrop();
    this._bindMobileAndPwa();
    this._bindResize();
    this._syncAllControlsToState();
    this.overlay.setOrbAppearance(this.state.light_color, this.state.rig_id === 'neon_cyber');
    this.overlay.setOrbPos(this.state.light_x, this.state.light_y, false);
    this.engine.updateParams(this.state);

    this._boot();
  }

  async _boot() {
    this.checkout.verifyStoredPass();
    initI18n();
    const params = new URLSearchParams(window.location.search);
    this._urlPresetId = params.get('preset') || '';
    this._urlTool = params.get('tool') || '';
    await this._loadSamples();
    this._applyUrlDeepLinks();
  }

  _applyUrlDeepLinks() {
    const presetId = this._urlPresetId;
    const tool = this._urlTool;
    if (presetId) {
      const preset = VIRAL_PRESETS.find((p) => p.id === presetId);
      if (preset) {
        Object.assign(this.state, preset.photo);
        const rig = LIGHTING_RIGS[this.state.rig_id];
        if (rig) {
          this.state.light_color = rig.color;
          this.state.light_x = rig.x;
          this.state.light_y = rig.y;
          this.state.light_z = rig.z;
        }
        this._syncAllControlsToState();
        this.overlay.setOrbAppearance(this.state.light_color, this.state.rig_id === 'neon_cyber');
        this.overlay.setOrbPos(this.state.light_x, this.state.light_y, false);
        this.engine.updateParams({
          ...this.state,
          clarity: Math.min(2.0, this.state.clarity + this.state.ocr_crisp * 1.15),
        });
        document.querySelectorAll('#viral-preset-grid .viral-chip').forEach((c) => {
          c.classList.toggle('active', c.dataset.presetId === preset.id);
        });
        showToast(`Applied "${preset.name}" look!`, 'vip');
      }
    }
    if (tool === 'beauty') {
      document.getElementById('btn-magic-beauty')?.click();
    } else if (tool === 'erase') {
      document.getElementById('btn-magic-erase')?.click();
    } else if (tool === 'outfit') {
      document.getElementById('btn-magic-outfit')?.click();
    } else if (tool === 'sharpen') {
      document.getElementById('btn-magic-sharpen')?.click();
    } else if (tool === 'face' || tool === 'social') {
      const dock = document.querySelector('.control-dock');
      if (dock) dock.setAttribute('data-active-tab', 'social');
      document.querySelectorAll('#mobile-dock-tabs .dock-tab-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.dockTab === 'social');
      });
    } else if (tool === 'relight') {
      this._setViewMode('orb');
    } else if (tool === 'bokeh') {
      const dock = document.querySelector('.control-dock');
      if (dock) dock.setAttribute('data-active-tab', 'lens');
      document.querySelectorAll('#mobile-dock-tabs .dock-tab-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.dockTab === 'lens');
      });
    }
  }

  _setStatus(text, mode = 'ready') {
    this.statusTextEl.textContent = text;
    this.statusEl.classList.remove('busy', 'error');
    if (mode === 'busy') this.statusEl.classList.add('busy');
    if (mode === 'error') this.statusEl.classList.add('error');
  }

  _fitFrameToViewport() {
    const stageRect = this.stageEl.getBoundingClientRect();
    const padX = 48;
    const padY = 68;
    const maxW = Math.max(240, stageRect.width - padX);
    const maxH = Math.max(200, stageRect.height - padY);
    const imgRatio = this.engine.imageWidth / Math.max(1, this.engine.imageHeight);

    let w = maxW;
    let h = w / imgRatio;
    if (h > maxH) {
      h = maxH;
      w = h * imgRatio;
    }

    this.frameEl.style.width = `${Math.round(w)}px`;
    this.frameEl.style.height = `${Math.round(h)}px`;
  }

  _bindResize() {
    const ro = new ResizeObserver(() => this._fitFrameToViewport());
    ro.observe(this.stageEl);
    window.addEventListener('resize', () => this._fitFrameToViewport());
  }

  _bindControls() {
    // View mode segmented control
    document.querySelectorAll('#view-mode-group .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        this._setViewMode(mode);
      });
    });

    // Slider bindings
    const sliderConfigs = [
      { id: 'slider-shadow-lift', key: 'shadow_lift', valId: 'val-shadow-lift', fmt: formatSigned },
      { id: 'slider-denoise', key: 'denoise', valId: 'val-denoise', fmt: (v) => Number(v).toFixed(2) },
      { id: 'slider-clarity', key: 'clarity', valId: 'val-clarity', fmt: formatSigned },
      { id: 'slider-warmth', key: 'warmth', valId: 'val-warmth', fmt: formatSigned },
      { id: 'slider-contrast', key: 'contrast', valId: 'val-contrast', fmt: formatSigned },
      { id: 'slider-ocr-crisp', key: 'ocr_crisp', valId: 'val-ocr-crisp', fmt: (v) => Number(v).toFixed(2) },
      { id: 'slider-light-intensity', key: 'light_intensity', valId: 'val-light-intensity', fmt: (v) => Number(v).toFixed(2) },
      { id: 'slider-light-z', key: 'light_z', valId: 'val-light-z', fmt: (v) => Number(v).toFixed(2) },
      { id: 'slider-ambient-dim', key: 'ambient_dim', valId: 'val-ambient-dim', fmt: (v) => Number(v).toFixed(2) },
      { id: 'slider-bokeh', key: 'bokeh_blur', valId: 'val-bokeh', fmt: bokehToApertureLabel },
      { id: 'slider-focal-depth', key: 'focal_depth', valId: 'val-focal-depth', fmt: (v) => Number(v).toFixed(2) },
    ];

    this.sliderConfigs = sliderConfigs;

    for (const cfg of sliderConfigs) {
      const input = document.getElementById(cfg.id);
      const valEl = document.getElementById(cfg.valId);
      if (!input) continue;
      input.addEventListener('input', () => {
        const num = parseFloat(input.value);
        this.state[cfg.key] = num;
        if (valEl) valEl.textContent = cfg.fmt(num);
        updateSliderFill(input);
        if (cfg.key === 'ocr_crisp' || cfg.key === 'clarity') {
          this.engine.updateParams({ clarity: Math.min(2.0, this.state.clarity + this.state.ocr_crisp * 1.15) });
        } else {
          this.engine.updateParams({ [cfg.key]: num });
        }
      });
    }

    // Reset buttons
    document.getElementById('btn-reset-free').addEventListener('click', () => {
      Object.assign(this.state, FREE_DEFAULTS);
      this._syncAllControlsToState();
      this.engine.updateParams(FREE_DEFAULTS);
      showToast('Free Clean HD adjustments reset.', 'info');
    });

    document.getElementById('btn-reset-vip').addEventListener('click', () => {
      Object.assign(this.state, VIP_DEFAULTS);
      this._syncAllControlsToState();
      this.overlay.setOrbAppearance(this.state.light_color, false);
      this.overlay.setOrbPos(this.state.light_x, this.state.light_y, false);
      this.engine.updateParams(VIP_DEFAULTS);
      showToast('3D Darkroom rig & lens reset.', 'info');
    });

    // 5 One-click Lighting Rigs
    document.querySelectorAll('#rig-grid .rig-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this._applyRig(chip.dataset.rig);
      });
    });

    // 4 Cinema Film Stocks
    document.querySelectorAll('#film-grid .film-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const lut = chip.dataset.lut;
        this.state.film_lut = lut;
        this._syncFilmChips();
        this.engine.updateParams({ film_lut: lut });
      });
    });

    // Export Buttons
    document.getElementById('btn-export-free').addEventListener('click', () => this._exportFree());
    document.getElementById('btn-export-vip').addEventListener('click', () => this._exportVip4K());
    document.getElementById('btn-share-compare').addEventListener('click', () => this._shareBeforeAfter());
  }

  _bindOcrSocialAndFaceTools() {
    // 12 Viral Internet Presets
    const presetGrid = document.getElementById('viral-preset-grid');
    if (presetGrid) {
      presetGrid.innerHTML = '';
      for (const preset of VIRAL_PRESETS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'viral-chip';
        btn.dataset.presetId = preset.id;
        btn.innerHTML = `<span class="viral-swatch" style="background:${preset.swatch}"></span><span class="viral-chip-meta"><strong>${preset.name}</strong><span>${preset.tag}</span></span>`;
        btn.addEventListener('click', () => {
          presetGrid.querySelectorAll('.viral-chip').forEach((c) => c.classList.toggle('active', c === btn));
          Object.assign(this.state, preset.photo);
          const rig = LIGHTING_RIGS[this.state.rig_id];
          if (rig) {
            this.state.light_color = rig.color;
            this.state.light_x = rig.x;
            this.state.light_y = rig.y;
            this.state.light_z = rig.z;
          }
          this._syncAllControlsToState();
          this.overlay.setOrbAppearance(this.state.light_color, this.state.rig_id === 'neon_cyber');
          this.overlay.setOrbPos(this.state.light_x, this.state.light_y, false);
          this.engine.updateParams({
            ...this.state,
            clarity: Math.min(2.0, this.state.clarity + this.state.ocr_crisp * 1.15),
          });
          showToast(`Applied "${preset.name}" preset!`, 'vip');
        });
        presetGrid.appendChild(btn);
      }
    }

    // 8 Social Templates
    const socialGrid = document.getElementById('social-template-grid');
    if (socialGrid) {
      socialGrid.innerHTML = '';
      for (const tpl of SOCIAL_TEMPLATES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `social-chip ${tpl.id === this.socialTemplate ? 'active' : ''}`;
        btn.dataset.tplId = tpl.id;
        btn.innerHTML = `<span class="viral-chip-meta"><strong>${tpl.short}</strong><span>${tpl.platform}</span></span>`;
        btn.addEventListener('click', () => {
          this.socialTemplate = tpl.id;
          socialGrid.querySelectorAll('.social-chip').forEach((c) => c.classList.toggle('active', c === btn));
          if (tpl.defaultW > 0 && tpl.defaultH > 0) {
            this.customW = tpl.defaultW;
            this.customH = tpl.defaultH;
            document.getElementById('input-custom-w').value = String(tpl.defaultW);
            document.getElementById('input-custom-h').value = String(tpl.defaultH);
          }
          this._updateMpReadout();
        });
        socialGrid.appendChild(btn);
      }
    }

    // Social border frame selector
    const frameSel = document.getElementById('select-frame-style');
    if (frameSel) {
      frameSel.innerHTML = SOCIAL_FRAMES.map((f) => `<option value="${f.id}">${f.name}</option>`).join('');
      frameSel.addEventListener('change', () => {
        this.frameStyle = frameSel.value;
      });
    }

    // Megapixel selector + custom W x H
    const mpSel = document.getElementById('select-mp-preset');
    const customRow = document.getElementById('custom-dim-row');
    if (mpSel) {
      mpSel.innerHTML = PHOTO_MP_PRESETS.map((p) => `<option value="${p.id}">${p.label}</option>`).join('');
      mpSel.addEventListener('change', () => {
        this.mpPreset = mpSel.value;
        customRow.classList.toggle('hidden', this.mpPreset !== 'custom');
        this._updateMpReadout();
      });
    }
    const cwEl = document.getElementById('input-custom-w');
    const chEl = document.getElementById('input-custom-h');
    if (cwEl && chEl) {
      const onDim = () => {
        this.customW = Math.max(64, Math.min(6400, Number(cwEl.value) || 1080));
        this.customH = Math.max(64, Math.min(6400, Number(chEl.value) || 1350));
        this._updateMpReadout();
      };
      cwEl.addEventListener('input', onDim);
      chEl.addEventListener('input', onDim);
    }

    // Export Format & Quality
    const fmtSel = document.getElementById('select-export-format');
    const qSlider = document.getElementById('slider-export-quality');
    const qVal = document.getElementById('val-export-quality');
    if (fmtSel) {
      fmtSel.addEventListener('change', () => {
        this.exportFormat = fmtSel.value;
      });
    }
    if (qSlider && qVal) {
      qSlider.addEventListener('input', () => {
        this.exportQuality = Number(qSlider.value);
        qVal.textContent = `${this.exportQuality}%`;
        updateSliderFill(qSlider);
      });
      updateSliderFill(qSlider);
    }

    // Creator Magic Studio: HD Sharpen, Beauty & Blush, Magic Object Eraser, Outfit Studio + Undo Stack
    this.magicHistory = [];
    this.activeMagicTool = null;
    this.beautyShade = 'rose';
    this.outfitStyle = 'black_suit';
    this.outfitPaintMode = false;
    this.hasMaskStrokes = false;

    const btnSharpen = document.getElementById('btn-magic-sharpen');
    const btnBeauty = document.getElementById('btn-magic-beauty');
    const btnErase = document.getElementById('btn-magic-erase');
    const btnOutfit = document.getElementById('btn-magic-outfit');
    const btnMagicUndo = document.getElementById('btn-magic-undo');
    const barBeauty = document.getElementById('magic-bar-beauty');
    const barErase = document.getElementById('magic-bar-erase');
    const barOutfit = document.getElementById('magic-bar-outfit');
    const brushCanvas = document.getElementById('brush-canvas');
    const brushCtx = brushCanvas.getContext('2d');

    // Offscreen white-on-transparent mask canvas synced to source image resolution
    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d');

    const syncBrushSize = () => {
      const rw = Math.max(1, this.frameEl.clientWidth || this.canvas.width);
      const rh = Math.max(1, this.frameEl.clientHeight || this.canvas.height);
      if (brushCanvas.width !== rw || brushCanvas.height !== rh) {
        brushCanvas.width = rw;
        brushCanvas.height = rh;
      }
      const iw = Math.max(1, this.engine.imageWidth || rw);
      const ih = Math.max(1, this.engine.imageHeight || rh);
      if (this.maskCanvas.width !== iw || this.maskCanvas.height !== ih) {
        this.maskCanvas.width = iw;
        this.maskCanvas.height = ih;
      }
    };

    const clearMask = () => {
      brushCtx.clearRect(0, 0, brushCanvas.width, brushCanvas.height);
      this.maskCtx.clearRect(0, 0, this.maskCanvas.width, this.maskCanvas.height);
      this.hasMaskStrokes = false;
    };

    const closeAllMagicBars = () => {
      this.activeMagicTool = null;
      this.outfitPaintMode = false;
      [barBeauty, barErase, barOutfit].forEach((b) => b.classList.add('hidden'));
      [btnBeauty, btnErase, btnOutfit].forEach((b) => b.classList.remove('active'));
      brushCanvas.classList.add('hidden');
      document.getElementById('btn-outfit-paint').classList.remove('active');
    };

    const openMagicTool = (tool) => {
      if (this.activeMagicTool === tool) {
        closeAllMagicBars();
        return;
      }
      closeAllMagicBars();
      this.activeMagicTool = tool;
      if (tool === 'beauty') {
        barBeauty.classList.remove('hidden');
        btnBeauty.classList.add('active');
      } else if (tool === 'erase') {
        barErase.classList.remove('hidden');
        btnErase.classList.add('active');
        syncBrushSize();
        clearMask();
        brushCanvas.classList.remove('hidden');
      } else if (tool === 'outfit') {
        barOutfit.classList.remove('hidden');
        btnOutfit.classList.add('active');
      }
    };

    btnBeauty.addEventListener('click', () => openMagicTool('beauty'));
    btnErase.addEventListener('click', () => openMagicTool('erase'));
    btnOutfit.addEventListener('click', () => openMagicTool('outfit'));
    document.getElementById('btn-close-beauty').addEventListener('click', closeAllMagicBars);
    document.getElementById('btn-close-erase').addEventListener('click', closeAllMagicBars);
    document.getElementById('btn-close-outfit').addEventListener('click', closeAllMagicBars);

    // 1-Click HD Super-Sharpen Toggle
    btnSharpen.addEventListener('click', () => {
      const turningOn = this.state.ocr_crisp < 0.5;
      this.state.ocr_crisp = turningOn ? 0.85 : 0.0;
      this.state.clarity = turningOn ? Math.max(this.state.clarity, 0.55) : 0.25;
      this._syncAllControlsToState();
      this.engine.updateParams({
        clarity: Math.min(2.0, this.state.clarity + this.state.ocr_crisp * 1.15),
      });
      btnSharpen.classList.toggle('active', turningOn);
      showToast(turningOn ? '✦ HD Super-Sharpen ON!' : 'HD Super-Sharpen OFF', turningOn ? 'vip' : 'info');
    });

    // Interactive Brush Painting (Magic Eraser + Outfit Paint Area)
    let isPainting = false;
    let lastPt = null;
    const drawBrushAt = (e) => {
      const rect = brushCanvas.getBoundingClientRect();
      const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
      const bx = nx * brushCanvas.width;
      const by = ny * brushCanvas.height;
      const mx = nx * this.maskCanvas.width;
      const my = ny * this.maskCanvas.height;
      const brushSz = Number(document.getElementById('sl-brush-size').value) || 32;
      const scaleM = this.maskCanvas.width / Math.max(1, brushCanvas.width);
      const isOutfitPaint = this.activeMagicTool === 'outfit';

      brushCtx.lineCap = 'round';
      brushCtx.lineJoin = 'round';
      brushCtx.strokeStyle = isOutfitPaint ? 'rgba(16, 185, 129, 0.52)' : 'rgba(225, 29, 72, 0.58)';
      brushCtx.lineWidth = brushSz;

      this.maskCtx.lineCap = 'round';
      this.maskCtx.lineJoin = 'round';
      this.maskCtx.strokeStyle = 'rgba(255, 255, 255, 1)';
      this.maskCtx.lineWidth = brushSz * scaleM;

      brushCtx.beginPath();
      this.maskCtx.beginPath();
      if (lastPt) {
        brushCtx.moveTo(lastPt.bx, lastPt.by);
        this.maskCtx.moveTo(lastPt.mx, lastPt.my);
      } else {
        brushCtx.moveTo(bx - 0.5, by);
        this.maskCtx.moveTo(mx - 0.5, my);
      }
      brushCtx.lineTo(bx, by);
      this.maskCtx.lineTo(mx, my);
      brushCtx.stroke();
      this.maskCtx.stroke();
      lastPt = { bx, by, mx, my };
      this.hasMaskStrokes = true;
    };

    brushCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      syncBrushSize();
      isPainting = true;
      lastPt = null;
      brushCanvas.setPointerCapture(e.pointerId);
      drawBrushAt(e);
    });
    brushCanvas.addEventListener('pointermove', (e) => {
      if (!isPainting) return;
      e.preventDefault();
      drawBrushAt(e);
    });
    window.addEventListener('pointerup', () => {
      isPainting = false;
      lastPt = null;
    });

    document.getElementById('btn-clear-mask').addEventListener('click', clearMask);
    document.getElementById('btn-outfit-clear').addEventListener('click', clearMask);

    // Push current image before any destructive Magic Studio edit
    const pushUndo = () => {
      if (this.currentImageBlob) {
        this.magicHistory.push(this.currentImageBlob);
        if (this.magicHistory.length > 8) this.magicHistory.shift();
        btnMagicUndo.classList.remove('hidden');
      }
    };

    btnMagicUndo.addEventListener('click', async () => {
      if (!this.magicHistory.length) return;
      const prev = this.magicHistory.pop();
      if (!this.magicHistory.length) btnMagicUndo.classList.add('hidden');
      await this._ingestImageBlob(prev);
      showToast('↶ Undid last magic edit!', 'info');
    });

    // Beauty Shade Chips + Apply
    document.querySelectorAll('#blush-shade-group .magic-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.beautyShade = chip.dataset.shade;
        document.querySelectorAll('#blush-shade-group .magic-chip').forEach((c) => c.classList.toggle('active', c === chip));
      });
    });

    document.getElementById('btn-apply-beauty').addEventListener('click', async () => {
      if (!this.currentImageBlob) return showToast('Load a photo first.', 'error');
      const btn = document.getElementById('btn-apply-beauty');
      const prevTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Applying…';
      try {
        const imgUrl = await this._blobToDataUrl(this.currentImageBlob);
        const res = await fetch('../api/beauty-retouch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image: imgUrl,
            blush: Number(document.getElementById('sl-beauty-blush').value),
            blush_shade: this.beautyShade,
            lip_tint: Number(document.getElementById('sl-beauty-lip').value),
            skin_smooth: Number(document.getElementById('sl-beauty-smooth').value),
            brighten: Number(document.getElementById('sl-beauty-glow').value),
            sharpen: 0.35,
          }),
        }).catch(() => null);
        if (!res || !res.ok) throw new Error(res ? `HTTP ${res.status}` : 'Backend offline');
        const data = await res.json();
        pushUndo();
        const outBlob = await (await fetch(data.result_image)).blob();
        await this._ingestImageBlob(outBlob);
        showToast(`✿ Beauty & ${this.beautyShade} blush applied!`, 'vip');
      } catch (err) {
        showToast(`Beauty error: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = prevTxt;
      }
    });

    // Apply Magic Object Eraser
    document.getElementById('btn-apply-erase').addEventListener('click', async () => {
      if (!this.currentImageBlob) return showToast('Load a photo first.', 'error');
      if (!this.hasMaskStrokes) return showToast('Paint over the object you want to erase first!', 'error');
      const btn = document.getElementById('btn-apply-erase');
      const prevTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Erasing…';
      try {
        const imgUrl = await this._blobToDataUrl(this.currentImageBlob);
        const maskUrl = this.maskCanvas.toDataURL('image/png');
        const res = await fetch('../api/magic-erase', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: imgUrl, mask: maskUrl, radius: 9 }),
        }).catch(() => null);
        if (!res || !res.ok) throw new Error(res ? `HTTP ${res.status}` : 'Backend offline');
        const data = await res.json();
        pushUndo();
        const outBlob = await (await fetch(data.result_image)).blob();
        clearMask();
        await this._ingestImageBlob(outBlob);
        showToast(`✎ Erased object (${data.erased_pixels} px filled cleanly)!`, 'vip');
      } catch (err) {
        showToast(`Eraser error: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = prevTxt;
      }
    });

    // Outfit Studio Style Chips + Paint Toggle + Apply
    document.querySelectorAll('#outfit-style-group .magic-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.outfitStyle = chip.dataset.style;
        document.querySelectorAll('#outfit-style-group .magic-chip').forEach((c) => c.classList.toggle('active', c === chip));
      });
    });

    const btnOutfitPaint = document.getElementById('btn-outfit-paint');
    btnOutfitPaint.addEventListener('click', () => {
      this.outfitPaintMode = !this.outfitPaintMode;
      btnOutfitPaint.classList.toggle('active', this.outfitPaintMode);
      if (this.outfitPaintMode) {
        syncBrushSize();
        brushCanvas.classList.remove('hidden');
        showToast('Paint over clothes to override auto-detection.', 'info');
      } else {
        brushCanvas.classList.add('hidden');
      }
    });

    document.getElementById('btn-apply-outfit').addEventListener('click', async () => {
      if (!this.currentImageBlob) return showToast('Load a photo first.', 'error');
      const btn = document.getElementById('btn-apply-outfit');
      const prevTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Restyling…';
      try {
        const imgUrl = await this._blobToDataUrl(this.currentImageBlob);
        const maskUrl = this.hasMaskStrokes ? this.maskCanvas.toDataURL('image/png') : '';
        const res = await fetch('../api/outfit-change', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image: imgUrl,
            mask: maskUrl,
            outfit_style: this.outfitStyle,
            custom_hex: document.getElementById('outfit-custom-color').value,
            fabric_finish: document.getElementById('select-fabric-finish').value,
            strength: 0.88,
          }),
        }).catch(() => null);
        if (!res || !res.ok) throw new Error(res ? `HTTP ${res.status}` : 'Backend offline');
        const data = await res.json();
        pushUndo();
        const outBlob = await (await fetch(data.result_image)).blob();
        clearMask();
        await this._ingestImageBlob(outBlob);
        showToast(`❖ Outfit restyled (${this.outfitStyle.replace('_', ' ')}) — face protected!`, 'vip');
      } catch (err) {
        showToast(`Outfit error: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = prevTxt;
      }
    });

    // AI Face Identity Restore (Anti-Drift)
    const refBtn = document.getElementById('btn-upload-face-ref');
    const refInput = document.getElementById('face-ref-input');
    const refStatus = document.getElementById('face-ref-status');
    const applyBtn = document.getElementById('btn-apply-face-fix');
    const undoBtn = document.getElementById('btn-undo-face-fix');

    const bindFaceSlider = (slId, valId, key, fmt) => {
      const s = document.getElementById(slId);
      const v = document.getElementById(valId);
      if (!s || !v) return;
      s.addEventListener('input', () => {
        this.faceState[key] = parseFloat(s.value);
        v.textContent = fmt(this.faceState[key]);
        updateSliderFill(s);
      });
      updateSliderFill(s);
    };
    bindFaceSlider('slider-face-blend', 'val-face-blend', 'blend', (v) => v.toFixed(2));
    bindFaceSlider('slider-face-color', 'val-face-color', 'color', (v) => v.toFixed(2));
    bindFaceSlider('slider-face-feather', 'val-face-feather', 'feather', (v) => v.toFixed(2));
    bindFaceSlider('slider-face-scale', 'val-face-scale', 'scale', (v) => `${v.toFixed(2)}×`);

    if (refBtn && refInput) {
      refBtn.addEventListener('click', () => refInput.click());
      refInput.addEventListener('change', async () => {
        const f = refInput.files?.[0];
        if (!f) return;
        refInput.value = '';
        const norm = await normalizeBlobForUpload(f);
        this.faceRefBlob = norm.bytes;
        refStatus.innerHTML = `Ref face: <strong>${f.name}</strong>`;
        applyBtn.disabled = false;
      });
    }

    if (applyBtn) {
      applyBtn.addEventListener('click', () => this._applyFaceRestore());
    }
    if (undoBtn) {
      undoBtn.addEventListener('click', async () => {
        if (!this.preFaceFixBlob) return;
        const restore = this.preFaceFixBlob;
        this.preFaceFixBlob = null;
        undoBtn.classList.add('hidden');
        await this._ingestImageBlob(restore);
        showToast('Restored image before face lock.', 'info');
      });
    }
  }

  _getTargetExportParams(isVip) {
    const mpObj = PHOTO_MP_PRESETS.find((p) => p.id === this.mpPreset);
    const targetMp = mpObj && mpObj.mp > 0 ? mpObj.mp : 0;
    const useCustom = this.mpPreset === 'custom';
    const maxLongEdge = isVip ? 6400 : 2560;
    const defaultLongEdge = isVip ? 3840 : 1920;
    const cappedMp = isVip ? targetMp : Math.min(4.0, targetMp);
    const dims = computeExactDimensions({
      srcW: this.engine.imageWidth || 1280,
      srcH: this.engine.imageHeight || 960,
      templateId: this.socialTemplate,
      targetMp: useCustom ? 0 : cappedMp,
      customW: useCustom ? this.customW : 0,
      customH: useCustom ? this.customH : 0,
      defaultLongEdge,
      maxLongEdge,
    });
    return {
      targetMp: useCustom ? 0 : cappedMp,
      customW: useCustom ? dims.width : 0,
      customH: useCustom ? dims.height : 0,
      dims,
    };
  }

  _updateMpReadout() {
    const el = document.getElementById('mp-live-readout');
    if (!el) return;
    const { dims } = this._getTargetExportParams(Boolean(this.checkout?.isActive));
    el.textContent = `${dims.width}×${dims.height} • ${dims.megapixels} MP`;
  }

  async _blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('Failed to read image bytes'));
      fr.readAsDataURL(blob);
    });
  }

  async _applyFaceRestore() {
    if (!this.currentImageBlob || !this.faceRefBlob) {
      showToast('Hãy tải cả ảnh AI hiện tại và ảnh mặt gốc (Ref Face).', 'error');
      return;
    }
    const btn = document.getElementById('btn-apply-face-fix');
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Đang khóa nét mặt gốc…';
    if (!this.preFaceFixBlob) this.preFaceFixBlob = this.currentImageBlob;

    try {
      const [aiUrl, refUrl] = await Promise.all([
        this._blobToDataUrl(this.currentImageBlob),
        this._blobToDataUrl(this.faceRefBlob),
      ]);
      let restoredDataUrl = null;
      let detectNote = '';

      try {
        const res = await fetch('../api/face-restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ai_image: aiUrl,
            ref_face_image: refUrl,
            blend_strength: this.faceState.blend,
            color_match: this.faceState.color,
            feather: this.faceState.feather,
            scale: this.faceState.scale,
          }),
        });
        if (res.ok) {
          const data = await res.json();
          restoredDataUrl = data.restored_image;
          detectNote = (data.ai_face_detected && data.ref_face_detected) ? 'OpenCV Auto-Face Lock' : 'Portrait Center Lock';
        }
      } catch {
        restoredDataUrl = null;
      }

      if (!restoredDataUrl) {
        // Pure-JS feathered elliptical fallback for offline/static Pages
        const [aiImg, refImg] = await Promise.all([loadImage(aiUrl), loadImage(refUrl)]);
        const c = document.createElement('canvas');
        c.width = aiImg.naturalWidth || aiImg.width;
        c.height = aiImg.naturalHeight || aiImg.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(aiImg, 0, 0, c.width, c.height);
        const fw = Math.round(c.width * 0.36 * this.faceState.scale);
        const fh = Math.round(c.height * 0.38 * this.faceState.scale);
        const fx = (c.width - fw) / 2;
        const fy = c.height * 0.14;
        ctx.save();
        ctx.globalAlpha = this.faceState.blend;
        ctx.beginPath();
        ctx.ellipse(fx + fw / 2, fy + fh / 2, fw / 2, fh / 2, 0, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(refImg, fx, fy, fw, fh);
        ctx.restore();
        restoredDataUrl = c.toDataURL('image/jpeg', 0.94);
        detectNote = 'Client Blend Fallback';
      }

      const restoredBlob = await (await fetch(restoredDataUrl)).blob();
      await this._ingestImageBlob(restoredBlob);
      document.getElementById('btn-undo-face-fix').classList.remove('hidden');
      showToast(`Đã khôi phục nét mặt gốc (${detectNote})! Zoom bằng Pixel Loupe để kiểm tra.`, 'vip');
    } catch (err) {
      showToast(`Face fix error: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }

  _bindMobileAndPwa() {
    // Mobile dock category tabs
    const dock = document.querySelector('.control-dock');
    const tabBtns = document.querySelectorAll('#mobile-dock-tabs .dock-tab-btn');
    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.dockTab;
        if (dock && tab) dock.setAttribute('data-active-tab', tab);
        tabBtns.forEach((b) => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-selected', String(active));
        });
      });
    });

    // Register Service Worker for installable PWA
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('../sw.js').catch(() => {});
    }

    // PWA Install App prompt handling
    const installBtn = document.getElementById('btn-install-pwa');
    const iosModal = document.getElementById('ios-install-modal');
    const closeIos = () => iosModal && iosModal.classList.add('hidden');
    document.getElementById('btn-close-ios-install').addEventListener('click', closeIos);
    document.getElementById('btn-got-it-install').addEventListener('click', closeIos);
    iosModal.addEventListener('click', (e) => {
      if (e.target === iosModal) closeIos();
    });

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (isStandalone && installBtn) {
      installBtn.classList.add('hidden');
    }

    this._deferredInstallPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this._deferredInstallPrompt = e;
      if (installBtn) installBtn.classList.remove('hidden');
    });

    window.addEventListener('appinstalled', () => {
      this._deferredInstallPrompt = null;
      if (installBtn) installBtn.classList.add('hidden');
      showToast('Lumina3D installed to your Home Screen!', 'vip');
    });

    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (this._deferredInstallPrompt) {
          this._deferredInstallPrompt.prompt();
          await this._deferredInstallPrompt.userChoice.catch(() => {});
          this._deferredInstallPrompt = null;
        } else {
          iosModal.classList.remove('hidden');
        }
      });
    }
  }

  async _shareBeforeAfter() {
    if (!this.engine.sourceImg) {
      showToast('Load a photo first to create a Before/After card.', 'error');
      return;
    }

    const btn = document.getElementById('btn-share-compare');
    btn.disabled = true;
    try {
      const natW = this.engine.sourceImg.naturalWidth || this.engine.imageWidth;
      const natH = this.engine.sourceImg.naturalHeight || this.engine.imageHeight;
      const scale = Math.min(1, 1600 / Math.max(natW, natH));
      const ow = Math.max(320, Math.round(natW * scale));
      const oh = Math.max(240, Math.round(natH * scale));

      const off = document.createElement('canvas');
      off.width = ow;
      off.height = oh;
      const offEngine = new WebGLRelightEngine(off, { preserveDrawingBuffer: true });
      let outCanvas = off;
      try {
        offEngine.setSourceImage(this.engine.sourceImg);
        if (this.engine.depthImg) offEngine.setDepthMap(this.engine.depthImg);
        if (this.engine.normalImg) offEngine.setNormalMap(this.engine.normalImg);
        offEngine.updateParams({
          ...this.state,
          split_x: 0.5,
          view_mode: 0,
        });
        if (offEngine.rafId !== null) {
          cancelAnimationFrame(offEngine.rafId);
          offEngine.rafId = null;
        }
        offEngine.dirty = false;
        off.width = ow;
        off.height = oh;
        offEngine.render();
        if (offEngine.gl) offEngine.gl.finish();

        const comp = document.createElement('canvas');
        comp.width = ow;
        comp.height = oh;
        const ctx = comp.getContext('2d');
        ctx.drawImage(off, 0, 0, ow, oh);

        // Crisp brass split line + minimal watermarked labels on viral share card
        const sx = Math.round(ow * 0.5);
        ctx.fillStyle = '#e5a93c';
        ctx.fillRect(sx - 1, 0, 3, oh);

        const pad = Math.max(12, Math.round(ow * 0.018));
        const fontSize = Math.max(13, Math.round(ow * 0.017));
        ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textBaseline = 'middle';

        const drawPill = (text, x, y, alignRight, accent) => {
          const metrics = ctx.measureText(text);
          const pw = Math.round(metrics.width + fontSize * 1.3);
          const ph = Math.round(fontSize * 1.9);
          const px = alignRight ? x - pw : x;
          ctx.fillStyle = 'rgba(11, 12, 14, 0.78)';
          ctx.beginPath();
          ctx.roundRect(px, y, pw, ph, 6);
          ctx.fill();
          ctx.strokeStyle = accent ? 'rgba(229, 169, 60, 0.85)' : 'rgba(255, 255, 255, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = accent ? '#f3c76b' : '#f4f4f5';
          ctx.fillText(text, px + fontSize * 0.65, y + ph / 2);
        };

        drawPill('BEFORE', pad, pad, false, false);
        drawPill('LUMINA3D • 3D RELIGHT', ow - pad, pad, true, true);
        outCanvas = comp;
      } finally {
        offEngine.dispose();
      }

      const blob = await new Promise((resolve) => outCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92));
      if (!blob) throw new Error('Could not encode comparison card.');

      const filename = `${this.currentBasename}-before-after.jpg`;
      const shareFile = new File([blob], filename, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [shareFile] })) {
        try {
          await navigator.share({
            files: [shareFile],
            title: 'Lumina3D — 3D Studio Relight',
            text: 'Rescued this dark photo with Lumina3D 3D Relight & f/1.4 Bokeh!',
          });
          showToast('Shared Before/After card!', 'vip');
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }

      triggerDownload(blob, filename);
      showToast('Saved Before/After comparison card for TikTok/Reels!', 'success');
    } catch (err) {
      showToast(`Share card error: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  _setViewMode(mode) {
    this.currentViewMode = mode;
    document.querySelectorAll('#view-mode-group .seg-btn').forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    this.overlay.setViewMode(mode);
    if (mode === 'split') {
      this.engine.updateParams({ view_mode: 0, split_x: this.overlay.splitX });
    } else if (mode === 'orb') {
      this.engine.updateParams({ view_mode: 0, split_x: -1.0 });
    } else if (mode === 'depth') {
      this.engine.updateParams({ view_mode: 1, split_x: -1.0 });
    } else if (mode === 'normal') {
      this.engine.updateParams({ view_mode: 2, split_x: -1.0 });
    }
  }

  _syncUndoButtons() {
    const u = document.getElementById('btn-pro-undo');
    const r = document.getElementById('btn-pro-redo');
    if (u) u.disabled = !this._imgUndoStack.length;
    if (r) r.disabled = !this._imgRedoStack.length;
  }

  async loadImageObject(img, label = 'AI Edit') {
    if (!img) return;
    if (this.currentImageBlob) {
      this._imgUndoStack.push({
        blob: this.currentImageBlob,
        contentType: this.currentContentType,
        basename: this.currentBasename,
      });
      if (this._imgUndoStack.length > 15) this._imgUndoStack.shift();
      this._imgRedoStack = [];
    }
    const cw = img.naturalWidth || img.width || 960;
    const ch = img.naturalHeight || img.height || 720;
    const off = document.createElement('canvas');
    off.width = cw;
    off.height = ch;
    off.getContext('2d').drawImage(img, 0, 0, cw, ch);
    const blob = await new Promise((resolve) => off.toBlob((b) => resolve(b), 'image/png'));
    if (!blob) throw new Error('Could not encode image result');
    this.currentBasename = `${this.currentBasename.split('-ai-')[0]}-ai-${label.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
    await this._ingestImageBlob(blob);
    this._syncUndoButtons();
    showToast(`Applied ${label} to darkroom canvas!`, 'vip');
  }

  async undoImageEdit() {
    if (!this._imgUndoStack.length) return false;
    const prev = this._imgUndoStack.pop();
    if (this.currentImageBlob) {
      this._imgRedoStack.push({
        blob: this.currentImageBlob,
        contentType: this.currentContentType,
        basename: this.currentBasename,
      });
    }
    this.currentBasename = prev.basename || this.currentBasename;
    await this._ingestImageBlob(prev.blob);
    this._syncUndoButtons();
    showToast('Undid last canvas edit.');
    return true;
  }

  async redoImageEdit() {
    if (!this._imgRedoStack.length) return false;
    const next = this._imgRedoStack.pop();
    if (this.currentImageBlob) {
      this._imgUndoStack.push({
        blob: this.currentImageBlob,
        contentType: this.currentContentType,
        basename: this.currentBasename,
      });
    }
    this.currentBasename = next.basename || this.currentBasename;
    await this._ingestImageBlob(next.blob);
    this._syncUndoButtons();
    showToast('Redid canvas edit.');
    return true;
  }

  setHoldBefore(active) {
    if (active) {
      if (this._preHoldView === null) {
        this._preHoldView = { split_x: this.state.split_x, view_mode: this.state.view_mode };
      }
      // Show 100% untouched original frame while held
      this.engine.updateParams({ view_mode: 0, split_x: 1.0 });
    } else if (this._preHoldView !== null) {
      const prev = this._preHoldView;
      this._preHoldView = null;
      this.engine.updateParams({
        view_mode: prev.view_mode,
        split_x: this.currentViewMode === 'split' ? this.overlay.splitX : -1.0,
      });
    }
  }

  applyPresetIntensity(factor) {
    const f = Math.max(0, Math.min(1, Number(factor)));
    this.state.light_intensity = Number((0.95 * f).toFixed(2));
    this.state.shadow_lift = Number((0.72 * f).toFixed(2));
    this.state.clarity = Number((0.35 * f).toFixed(2));
    this.state.bokeh_blur = Number((0.62 * f).toFixed(2));
    this._syncAllControlsToState();
    this.engine.updateParams({
      light_intensity: this.state.light_intensity,
      shadow_lift: this.state.shadow_lift,
      clarity: this.state.clarity,
      bokeh_blur: this.state.bokeh_blur,
    });
  }

  loadProDemoLook() {
    this._applyRig({
      rig: 'golden_hour',
      light_intensity: 1.05,
      ambient_dim: 0.44,
      bokeh_blur: 0.68,
      focal_depth: 0.76,
      film_lut: 'portra_400',
    });
    this.state.shadow_lift = 0.76;
    this.state.clarity = 0.36;
    this.state.contrast = 0.22;
    this.state.warmth = 0.14;
    this._syncAllControlsToState();
    this.engine.updateParams(this.state);
    this._setViewMode('split');
    showToast('Loaded Editorial Demo Look (Golden Hour + Portra 400 + f/2.0 Bokeh)!', 'vip');
  }

  _applyRig(rigInput) {
    if (!rigInput) return;
    const rigId = typeof rigInput === 'string' ? rigInput : (rigInput.rig || rigInput.id || 'golden_hour');
    const preset = LIGHTING_RIGS[rigId];
    if (!preset) return;

    this.state.rig_id = rigId;
    this.state.light_color = preset.color;
    this.state.light_x = preset.x;
    this.state.light_y = preset.y;
    this.state.light_z = preset.z;
    this.state.light_intensity = preset.intensity;
    this.state.ambient_dim = preset.ambient_dim;

    // Allow backend suggested_rig object to override defaults if supplied
    if (typeof rigInput === 'object') {
      if (typeof rigInput.light_x === 'number') this.state.light_x = rigInput.light_x;
      if (typeof rigInput.light_y === 'number') this.state.light_y = rigInput.light_y;
      if (typeof rigInput.light_z === 'number') this.state.light_z = rigInput.light_z;
      if (typeof rigInput.light_intensity === 'number') this.state.light_intensity = rigInput.light_intensity;
      if (typeof rigInput.ambient_dim === 'number') this.state.ambient_dim = rigInput.ambient_dim;
      if (typeof rigInput.light_color === 'string') this.state.light_color = rigInput.light_color;
      if (typeof rigInput.bokeh_blur === 'number') this.state.bokeh_blur = rigInput.bokeh_blur;
      if (typeof rigInput.focal_depth === 'number') this.state.focal_depth = rigInput.focal_depth;
      if (typeof rigInput.film_lut === 'string') this.state.film_lut = rigInput.film_lut;
    }

    this._syncAllControlsToState();
    this.overlay.setOrbAppearance(this.state.light_color, rigId === 'neon_cyber');
    this.overlay.setOrbPos(this.state.light_x, this.state.light_y, false);
    this.engine.updateParams({
      rig_id: this.state.rig_id,
      light_color: this.state.light_color,
      light_x: this.state.light_x,
      light_y: this.state.light_y,
      light_z: this.state.light_z,
      light_intensity: this.state.light_intensity,
      ambient_dim: this.state.ambient_dim,
      bokeh_blur: this.state.bokeh_blur,
      focal_depth: this.state.focal_depth,
      film_lut: this.state.film_lut,
    });
  }

  _syncRigChips() {
    const activeRig = LIGHTING_RIGS[this.state.rig_id];
    const labelEl = document.getElementById('active-rig-name');
    if (labelEl && activeRig) labelEl.textContent = activeRig.name;

    document.querySelectorAll('#rig-grid .rig-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.rig === this.state.rig_id);
    });
  }

  _syncFilmChips() {
    document.querySelectorAll('#film-grid .film-chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.lut === this.state.film_lut);
    });
  }

  _syncAllControlsToState() {
    for (const cfg of this.sliderConfigs) {
      const input = document.getElementById(cfg.id);
      const valEl = document.getElementById(cfg.valId);
      if (!input) continue;
      input.value = String(this.state[cfg.key]);
      if (valEl) valEl.textContent = cfg.fmt(this.state[cfg.key]);
      updateSliderFill(input);
    }
    this._syncRigChips();
    this._syncFilmChips();
  }

  _bindUploadAndDragDrop() {
    const uploadBtn = document.getElementById('btn-upload');
    const fileInput = document.getElementById('file-input');

    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      fileInput.value = '';
      await this._loadUserFile(file);
    });

    let dragDepth = 0;
    this.stageEl.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth += 1;
      this.dropOverlayEl.classList.remove('hidden');
    });
    this.stageEl.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    this.stageEl.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.dropOverlayEl.classList.add('hidden');
      }
    });
    this.stageEl.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      this.dropOverlayEl.classList.add('hidden');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('Please drop a JPEG, PNG, or WebP image file.', 'error');
        return;
      }
      await this._loadUserFile(file);
    });
  }

  async _loadSamples() {
    const strip = document.getElementById('sample-strip');
    this._setStatus('Loading demo darkroom photos…', 'busy');
    try {
      let res = await fetch('../api/photo/samples').catch(() => null);
      if (!res || !res.ok) {
        res = await fetch('./samples/manifest.json');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const rawSamples = Array.isArray(data.samples) ? data.samples : [];
      const samples = rawSamples.map((s) => ({
        ...s,
        url: typeof s.url === 'string' && s.url.startsWith('/samples/') ? `.${s.url}` : s.url,
      }));
      strip.innerHTML = '';

      if (samples.length === 0) {
        this._setStatus('Upload a photo to begin', 'ready');
        return;
      }

      samples.forEach((sample, idx) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sample-chip';
        chip.dataset.sampleId = sample.id;

        const thumb = document.createElement('img');
        thumb.className = 'sample-thumb';
        thumb.src = sample.url;
        thumb.alt = sample.title || `Sample ${idx + 1}`;
        thumb.loading = 'eager';

        const meta = document.createElement('span');
        meta.className = 'sample-meta';
        const title = document.createElement('span');
        title.className = 'sample-title';
        title.textContent = sample.title || `Demo ${idx + 1}`;
        const flaw = document.createElement('span');
        flaw.className = 'sample-flaw';
        flaw.textContent = sample.flaw || sample.subtitle || 'Low Light';

        meta.append(title, flaw);
        chip.append(thumb, meta);
        chip.addEventListener('click', () => this._selectSample(sample, chip));
        strip.appendChild(chip);
      });

      // Auto-load the first demo photo and run /api/analyze-depth immediately
      const firstChip = strip.querySelector('.sample-chip');
      await this._selectSample(samples[0], firstChip);
    } catch (err) {
      this._setStatus('Could not load demo samples', 'error');
      showToast(`Failed to load samples: ${err.message}`, 'error');
    }
  }

  async _selectSample(sample, chipEl) {
    document.querySelectorAll('#sample-strip .sample-chip').forEach((c) => {
      c.classList.toggle('active', c === chipEl);
    });
    this.currentSampleMeta = sample;
    if (sample.suggested_rig) {
      this._applyRig(sample.suggested_rig);
    }
    this.currentBasename = sample.id || 'lumina3d-sample';
    this._setStatus(`Loading ${sample.title || 'demo photo'}…`, 'busy');
    try {
      const res = await fetch(sample.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      await this._ingestImageBlob(blob);
    } catch (err) {
      this._setStatus('Failed to load sample image', 'error');
      showToast(`Sample load error: ${err.message}`, 'error');
    }
  }

  async _loadUserFile(file) {
    document.querySelectorAll('#sample-strip .sample-chip').forEach((c) => c.classList.remove('active'));
    this.currentSampleMeta = null;
    this.currentBasename = (file.name || 'lumina3d-photo').replace(/\.[^.]+$/, '');
    this._setStatus('Preparing uploaded photo…', 'busy');
    await this._ingestImageBlob(file);
  }

  _buildClientDepthAndNormals(img) {
    const maxSide = 384;
    const iw = img.naturalWidth || img.width || 640;
    const ih = img.naturalHeight || img.height || 480;
    const scale = Math.min(1, maxSide / Math.max(iw, ih));
    const w = Math.max(32, Math.round(iw * scale));
    const h = Math.max(32, Math.round(ih * scale));

    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = w;
    srcCanvas.height = h;
    const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    sCtx.drawImage(img, 0, 0, w, h);
    const pixels = sCtx.getImageData(0, 0, w, h).data;

    const luma = new Float32Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      const p = i * 4;
      luma[i] = (0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2]) / 255;
    }

    const depth = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      const ny = y / Math.max(1, h - 1);
      for (let x = 0; x < w; x += 1) {
        const nx = x / Math.max(1, w - 1);
        const dx = (nx - 0.5) / 0.42;
        const dy = (ny - 0.62) / 0.52;
        const radial = Math.exp(-(dx * dx + dy * dy) * 0.9);
        const idx = y * w + x;
        const rx = x > 0 && x < w - 1 ? Math.abs(luma[idx + 1] - luma[idx - 1]) : 0;
        const ry = y > 0 && y < h - 1 ? Math.abs(luma[idx + w] - luma[idx - w]) : 0;
        const edgeSal = Math.min(1, (rx + ry) * 2.2);
        depth[idx] = Math.max(0.02, Math.min(0.99, radial * 0.78 + ny * 0.14 + edgeSal * 0.16));
      }
    }

    const dCanvas = document.createElement('canvas');
    dCanvas.width = w;
    dCanvas.height = h;
    const dCtx = dCanvas.getContext('2d');
    const dData = dCtx.createImageData(w, h);

    const nCanvas = document.createElement('canvas');
    nCanvas.width = w;
    nCanvas.height = h;
    const nCtx = nCanvas.getContext('2d');
    const nData = nCtx.createImageData(w, h);

    for (let y = 0; y < h; y += 1) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(h - 1, y + 1);
      for (let x = 0; x < w; x += 1) {
        const x0 = Math.max(0, x - 1);
        const x1 = Math.min(w - 1, x + 1);
        const i = y * w + x;
        const dv = Math.round(depth[i] * 255);
        const p = i * 4;
        dData.data[p] = dv;
        dData.data[p + 1] = dv;
        dData.data[p + 2] = dv;
        dData.data[p + 3] = 255;

        const ddx = (depth[y * w + x1] - depth[y * w + x0]) * 5.2 + (luma[y * w + x1] - luma[y * w + x0]) * 1.4;
        const ddy = (depth[y1 * w + x] - depth[y0 * w + x]) * 5.2 + (luma[y1 * w + x] - luma[y0 * w + x]) * 1.4;
        let nx = -ddx;
        let ny = ddy;
        let nz = 0.55;
        const inv = 1 / Math.hypot(nx, ny, nz);
        nx *= inv;
        ny *= inv;
        nz *= inv;
        nData.data[p] = Math.round((nx * 0.5 + 0.5) * 255);
        nData.data[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        nData.data[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        nData.data[p + 3] = 255;
      }
    }

    dCtx.putImageData(dData, 0, 0);
    nCtx.putImageData(nData, 0, 0);
    return { depthEl: dCanvas, normalEl: nCanvas, width: w, height: h };
  }

  async _renderOffscreenJpeg(maxLongEdge, isVip) {
    if (!this.engine.sourceImg) {
      throw new Error('No image loaded.');
    }
    const { dims } = this._getTargetExportParams(isVip);
    const ow = dims.width || maxLongEdge;
    const oh = dims.height || Math.round(maxLongEdge * 0.75);

    const off = document.createElement('canvas');
    off.width = ow;
    off.height = oh;
    const offEngine = new WebGLRelightEngine(off, { preserveDrawingBuffer: true });
    try {
      offEngine.setSourceImage(this.engine.sourceImg);
      if (this.engine.depthImg) offEngine.setDepthMap(this.engine.depthImg);
      if (this.engine.normalImg) offEngine.setNormalMap(this.engine.normalImg);
      offEngine.updateParams({
        ...this.state,
        clarity: Math.min(2.0, this.state.clarity + this.state.ocr_crisp * 1.15),
        ...(isVip ? {} : { light_intensity: 0, ambient_dim: 0, bokeh_blur: 0, film_lut: 'none' }),
        split_x: -1.0,
        view_mode: 0,
      });

      if (offEngine.rafId !== null) {
        cancelAnimationFrame(offEngine.rafId);
        offEngine.rafId = null;
      }
      offEngine.dirty = false;
      off.width = ow;
      off.height = oh;
      offEngine.render();
      if (offEngine.gl) offEngine.gl.finish();

      const framed = drawSocialFrameOnCanvas(off, this.frameStyle, 'Lumina Studio');
      const mime = this.exportFormat === 'png' ? 'image/png' : (this.exportFormat === 'webp' ? 'image/webp' : 'image/jpeg');
      const ext = this.exportFormat === 'png' ? 'png' : (this.exportFormat === 'webp' ? 'webp' : 'jpg');
      const q = Math.max(0.7, Math.min(1, this.exportQuality / 100));

      let blob = await new Promise((resolve) => framed.toBlob((b) => resolve(b), mime, q));
      if (!blob) {
        const dataUrl = framed.toDataURL(mime, q);
        const bin = atob(dataUrl.split(',')[1]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        blob = new Blob([bytes], { type: mime });
      }
      if (!blob || blob.size === 0) throw new Error('Could not encode image output.');
      return { blob, resolution: `${framed.width}x${framed.height}`, ext };
    } finally {
      offEngine.dispose();
    }
  }

  async _ingestImageBlob(rawBlob) {
    const seq = ++this.analyzeSeq;
    const normalized = await normalizeBlobForUpload(rawBlob);
    this.currentImageBlob = normalized.bytes;
    this.currentContentType = normalized.contentType;

    let loadedImg = null;
    const objUrl = URL.createObjectURL(normalized.bytes);
    try {
      loadedImg = await loadImage(objUrl);
      if (seq !== this.analyzeSeq) return;
      this.engine.setSourceImage(loadedImg);
      this._fitFrameToViewport();
      this._updateMpReadout();
    } finally {
      URL.revokeObjectURL(objUrl);
    }

    // Run 3D depth + surface normal analysis immediately (API first, static fallback on GitHub Pages)
    this._setStatus('Analyzing 3D Normals & Depth Map…', 'busy');
    try {
      let res = null;
      try {
        res = await fetch('../api/analyze-depth', {
          method: 'POST',
          headers: { 'Content-Type': this.currentContentType },
          body: this.currentImageBlob,
        });
      } catch {
        res = null;
      }

      if (!res || res.status === 404 || res.status === 405) {
        if (this.currentSampleMeta?.depth_url && this.currentSampleMeta?.normal_url) {
          const [dImg, nImg] = await Promise.all([
            loadImage(this.currentSampleMeta.depth_url),
            loadImage(this.currentSampleMeta.normal_url),
          ]);
          if (seq !== this.analyzeSeq) return;
          this.engine.setDepthMap(dImg);
          this.engine.setNormalMap(nImg);
          const faces = Number(this.currentSampleMeta.faces_detected || 0);
          const faceNote = faces > 0 ? ` • ${faces} ${faces === 1 ? 'face' : 'faces'}` : '';
          this._setStatus(`AI Depth Ready • ${dImg.width}×${dImg.height}${faceNote}`, 'ready');
          return;
        }
        const local = this._buildClientDepthAndNormals(loadedImg);
        if (seq !== this.analyzeSeq) return;
        this.engine.setDepthMap(local.depthEl);
        this.engine.setNormalMap(local.normalEl);
        this._setStatus(`Client 3D Depth Ready • ${local.width}×${local.height}`, 'ready');
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || errData.message || `HTTP ${res.status}`);
      }
      const data = await res.json();
      if (seq !== this.analyzeSeq) return;

      const promises = [];
      if (data.depth_map) {
        promises.push(loadImage(data.depth_map).then((dImg) => this.engine.setDepthMap(dImg)));
      }
      if (data.normal_map) {
        promises.push(loadImage(data.normal_map).then((nImg) => this.engine.setNormalMap(nImg)));
      }
      await Promise.all(promises);

      const dims = `${data.width || this.engine.imageWidth}×${data.height || this.engine.imageHeight}`;
      const faces = Number(data.faces_detected || 0);
      const faceNote = faces > 0 ? ` • ${faces} ${faces === 1 ? 'face' : 'faces'}` : '';
      this._setStatus(`AI Depth Ready • ${dims}${faceNote}`, 'ready');
    } catch (err) {
      if (seq !== this.analyzeSeq) return;
      this._setStatus('Depth analysis unavailable — Base shader active', 'error');
      showToast(`3D analysis error: ${err.message}`, 'error');
    }
  }

  async _exportFree() {
    if (!this.currentImageBlob) {
      showToast('Load a photo first before exporting.', 'error');
      return;
    }

    const btn = document.getElementById('btn-export-free');
    const prev = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Rendering Clean HD Master…';

    try {
      const exp = this._getTargetExportParams(false);
      const qs = new URLSearchParams({
        shadow_lift: this.state.shadow_lift.toFixed(2),
        denoise: this.state.denoise.toFixed(2),
        warmth: this.state.warmth.toFixed(2),
        contrast: this.state.contrast.toFixed(2),
        clarity: this.state.clarity.toFixed(2),
        ocr_crisp: (this.state.ocr_crisp || 0).toFixed(2),
        aspect: this.socialTemplate,
        target_mp: String(exp.targetMp),
        custom_w: String(exp.customW),
        custom_h: String(exp.customH),
        format: this.exportFormat,
        quality: String(this.exportQuality),
        frame_style: this.frameStyle,
      });
      let res = null;
      try {
        res = await fetch(`../api/free-enhance?${qs.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': this.currentContentType },
          body: this.currentImageBlob,
        });
      } catch {
        res = null;
      }

      let resHeader;
      let blob;
      let ext = this.exportFormat;
      if (!res || res.status === 404 || res.status === 405) {
        const out = await this._renderOffscreenJpeg(1920, false);
        blob = out.blob;
        ext = out.ext;
        resHeader = `${out.resolution} • WebGL2`;
      } else if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      } else {
        const mpHdr = res.headers.get('X-Output-Megapixels');
        resHeader = `${res.headers.get('X-Output-Resolution') || 'HD'}${mpHdr ? ` (${mpHdr} MP)` : ''}`;
        blob = await res.blob();
      }

      triggerDownload(blob, `${this.currentBasename}-clean-${this.socialTemplate}.${ext}`);
      showToast(`Downloaded ${ext.toUpperCase()} (${resHeader}) — No Watermark!`, 'success');
    } catch (err) {
      showToast(`Clean HD export failed: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prev;
    }
  }

  async _exportVip4K() {
    if (!this.currentImageBlob) {
      showToast('Load a photo first before exporting.', 'error');
      return;
    }

    const isActive = await this.checkout.ensureActivePass();
    if (!isActive) {
      this.checkout.openCheckout(() => this._exportVip4K());
      return;
    }

    const btn = document.getElementById('btn-export-vip');
    btn.disabled = true;
    const textEl = document.getElementById('btn-export-vip-text');
    const prevText = textEl.textContent;
    textEl.textContent = 'Rendering 4K Ultra-HD Master (3840p)…';

    try {
      const exp = this._getTargetExportParams(true);
      const qs = new URLSearchParams({
        shadow_lift: this.state.shadow_lift.toFixed(2),
        denoise: this.state.denoise.toFixed(2),
        warmth: this.state.warmth.toFixed(2),
        contrast: this.state.contrast.toFixed(2),
        clarity: this.state.clarity.toFixed(2),
        ocr_crisp: (this.state.ocr_crisp || 0).toFixed(2),
        light_x: this.state.light_x.toFixed(3),
        light_y: this.state.light_y.toFixed(3),
        light_z: this.state.light_z.toFixed(3),
        light_intensity: this.state.light_intensity.toFixed(2),
        light_color: this.state.rig_id || 'golden_hour',
        ambient_dim: this.state.ambient_dim.toFixed(2),
        bokeh_blur: this.state.bokeh_blur.toFixed(2),
        focal_depth: this.state.focal_depth.toFixed(2),
        film_lut: this.state.film_lut,
        aspect: this.socialTemplate,
        target_mp: String(exp.targetMp),
        custom_w: String(exp.customW),
        custom_h: String(exp.customH),
        format: this.exportFormat,
        quality: String(this.exportQuality),
        frame_style: this.frameStyle,
      });

      let res = null;
      try {
        res = await fetch(`../api/vip-render-4k?${qs.toString()}`, {
          method: 'POST',
          headers: {
            'Content-Type': this.currentContentType,
            'X-VIP-Token': this.checkout.getToken() || '',
          },
          body: this.currentImageBlob,
        });
      } catch {
        res = null;
      }

      if (res && res.status === 402) {
        this.checkout.invalidatePass();
        this.checkout.openCheckout(() => this._exportVip4K());
        showToast('Lifetime VIP Pass required for 4K/24MP Master exports.', 'vip');
        return;
      }

      let resHeader;
      let blob;
      let ext = this.exportFormat;
      if (!res || res.status === 404 || res.status === 405) {
        const out = await this._renderOffscreenJpeg(3840, true);
        blob = out.blob;
        ext = out.ext;
        resHeader = `${out.resolution} • WebGL2`;
        if (typeof this.checkout.recordLocalExport === 'function') {
          this.checkout.recordLocalExport();
        }
      } else if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || errData.detail || `HTTP ${res.status}`);
      } else {
        const mpHdr = res.headers.get('X-Output-Megapixels');
        resHeader = `${res.headers.get('X-Output-Resolution') || '3840px'}${mpHdr ? ` (${mpHdr} MP)` : ''}`;
        blob = await res.blob();
      }

      triggerDownload(blob, `${this.currentBasename}-lumina3d-vip-${this.socialTemplate}.${ext}`);
      showToast(`Exported VIP Master ${ext.toUpperCase()} (${resHeader})!`, 'vip');
    } catch (err) {
      showToast(`4K export failed: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      textEl.textContent = prevText;
      this.checkout._syncUI();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    window.__luminaApp = new LuminaApp();
  } catch (err) {
    console.error('[Lumina3D] Fatal startup error:', err);
    showToast(`Startup error: ${err.message}`, 'error');
  }
});
