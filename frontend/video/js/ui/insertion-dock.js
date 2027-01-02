/**
 * Lumina Studio Pro NLE — Flagship Left Insertion Dock (7 Icon Rail Tabs)
 * Tabs: Media | Audio | Text | Stickers | Effects | Transitions | AI Studio
 * Every item supports BOTH 1-click `+` insert AND HTML5 Drag & Drop onto any Timeline Track!
 */

import { listStoreAssets } from '../../../shared/asset-store.js?v=1';
import { BUILTIN_BGM_TRACKS, BUILTIN_SFX_TRACKS } from '../audio/audio-mixer.js';
import { VIRAL_PRESETS } from '../../../shared/presets.js?v=1';

const TEXT_TEMPLATES = [
  { id: 'title_bold', name: 'Hero Title', content: 'CINEMATIC TITLE', stylePatch: { fontSize: 64, bold: true, color: '#FFFFFF', showBg: false } },
  { id: 'lower_third', name: 'Lower Third', content: 'Creator Name • Pro Studio', stylePatch: { fontSize: 34, bold: true, color: '#FFFFFF', showBg: true, bgColor: 'rgba(17,19,24,0.85)', yOffset: 0.34 } },
  { id: 'capcut_pop', name: 'Viral Caption', content: 'Watch this transition!', stylePatch: { fontSize: 48, bold: true, color: '#FDE047', showBg: true, bgColor: 'rgba(9,10,13,0.78)', yOffset: 0.28 } },
  { id: 'watermark', name: 'Watermark', content: '© LUMINA STUDIO', stylePatch: { fontSize: 22, bold: false, color: 'rgba(255,255,255,0.68)', showBg: false, yOffset: 0.42 } },
];

const STICKERS = [
  { shape: 'emoji', content: '✨', name: 'Sparkles' },
  { shape: 'emoji', content: '🔥', name: 'Fire' },
  { shape: 'emoji', content: '🎬', name: 'Clapper' },
  { shape: 'emoji', content: '💎', name: 'Diamond' },
  { shape: 'emoji', content: '⚡', name: 'Bolt' },
  { shape: 'emoji', content: '❤️', name: 'Heart' },
  { shape: 'arrow', content: '➜', name: 'Arrow Pointer', color: '#F59E0B' },
  { shape: 'box', content: '▭', name: 'Highlight Box', color: '#4F7CFF' },
  { shape: 'blur', content: '▒', name: 'Blur Censor', color: '#64748B' },
  { shape: 'progress', content: '▬', name: 'Progress Bar', color: '#4F7CFF' },
];

const TRANSITIONS = [
  { id: 'crossfade', name: 'Crossfade', desc: 'Smooth dissolve' },
  { id: 'wipe', name: 'Cinema Wipe', desc: 'Horizontal sweep' },
  { id: 'zoom', name: 'Zoom Snap', desc: 'Punch-in scale' },
  { id: 'flash', name: 'White Flash', desc: 'Beat drop flash' },
  { id: 'none', name: 'Hard Cut', desc: 'Remove transition' },
];

export class InsertionDock {
  /**
   * @param {{ railEl: HTMLElement, contentEl: HTMLElement, searchEl: HTMLInputElement, titleEl: HTMLElement, getSamples: () => any[], handlers: Record<string, Function> }} opts
   */
  constructor({ railEl, contentEl, searchEl, titleEl, getSamples, handlers }) {
    this.railEl = railEl;
    this.contentEl = contentEl;
    this.searchEl = searchEl;
    this.titleEl = titleEl;
    this.getSamples = getSamples || (() => []);
    this.handlers = handlers || {};
    this.activeTab = 'media';
    this.query = '';
    this.insertMode = 'append'; // 'append' | 'insert' | 'overlay'
    this.sharedAssets = [];
    this.transDur = 0.5;

    this.railEl?.querySelectorAll('[data-rail]').forEach((btn) => {
      btn.addEventListener('click', () => this.switchTab(btn.dataset.rail));
    });
    this.searchEl?.addEventListener('input', () => {
      this.query = (this.searchEl.value || '').trim().toLowerCase();
      this.render();
    });
  }

  async refreshSharedAssets() {
    try {
      this.sharedAssets = await listStoreAssets('');
    } catch {
      this.sharedAssets = [];
    }
    if (this.activeTab === 'media' || this.activeTab === 'audio') this.render();
  }

  switchTab(tab) {
    this.activeTab = tab;
    this.railEl?.querySelectorAll('[data-rail]').forEach((b) => b.classList.toggle('active', b.dataset.rail === tab));
    const names = {
      media: 'Media & Assets',
      audio: 'Audio & SFX',
      text: 'Text & Captions',
      stickers: 'Stickers & Shapes',
      effects: 'Effects & Filters',
      transitions: 'Transitions',
      ai: 'AI Studio',
    };
    if (this.titleEl) this.titleEl.textContent = names[tab] || 'Library';
    if (tab === 'media' || tab === 'audio') this.refreshSharedAssets();
    else this.render();
  }

  _match(str) {
    if (!this.query) return true;
    return String(str || '').toLowerCase().includes(this.query);
  }

  _makeDraggable(el, payload) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('application/lumina-item', JSON.stringify(payload));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      el.classList.add('dragging-card');
    });
    el.addEventListener('dragend', () => el.classList.remove('dragging-card'));
  }

  _createCard({ title, meta, thumbHtml, dragPayload, onAdd, accentClass = '' }) {
    const card = document.createElement('div');
    card.className = `ins-card ${accentClass}`;
    card.innerHTML = `
      <div class="ins-thumb">${thumbHtml}</div>
      <div class="ins-meta"><strong>${title}</strong><small>${meta}</small></div>
      <button class="ins-add-btn" type="button" title="Add to Timeline">+</button>
    `;
    card.querySelector('.ins-add-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      onAdd();
    });
    card.addEventListener('dblclick', () => onAdd());
    if (dragPayload) this._makeDraggable(card, dragPayload);
    return card;
  }

  render() {
    if (!this.contentEl) return;
    this.contentEl.innerHTML = '';

    if (this.activeTab === 'media') {
      // Top quick actions bar
      const top = document.createElement('div');
      top.className = 'ins-action-block';
      top.innerHTML = `
        <div class="ins-btn-row">
          <button type="button" class="ins-btn primary" data-act="upload">+ Import</button>
          <button type="button" class="ins-btn" data-act="color">+ Matte</button>
          <button type="button" class="ins-btn" data-act="freeze">Freeze Frame</button>
        </div>
        <div class="ins-mode-row">
          <span class="ins-mode-lbl">Insert:</span>
          <button type="button" class="ins-mode-chip ${this.insertMode === 'append' ? 'active' : ''}" data-im="append">Append</button>
          <button type="button" class="ins-mode-chip ${this.insertMode === 'insert' ? 'active' : ''}" data-im="insert">At Head</button>
          <button type="button" class="ins-mode-chip ${this.insertMode === 'overlay' ? 'active' : ''}" data-im="overlay">PIP</button>
        </div>
      `;
      top.querySelector('[data-act="upload"]').addEventListener('click', () => this.handlers.onUploadMedia?.());
      top.querySelector('[data-act="color"]').addEventListener('click', () => this.handlers.onAddColorClip?.());
      top.querySelector('[data-act="freeze"]').addEventListener('click', () => this.handlers.onFreezeFrame?.());
      top.querySelectorAll('[data-im]').forEach((b) => {
        b.addEventListener('click', () => {
          this.insertMode = b.dataset.im;
          this.handlers.onInsertModeChange?.(this.insertMode);
          this.render();
        });
      });
      this.contentEl.appendChild(top);

      // Shared Asset Library items (Photos from /photo/, AI Videos from /ai-video/)
      const sharedVisuals = this.sharedAssets.filter((a) => (a.kind === 'image' || a.kind === 'video') && this._match(a.name));
      if (sharedVisuals.length) {
        const hdr = document.createElement('div');
        hdr.className = 'ins-sec-hdr';
        hdr.textContent = `Shared Project Store (${sharedVisuals.length})`;
        this.contentEl.appendChild(hdr);
        const grid = document.createElement('div');
        grid.className = 'ins-grid-2';
        for (const a of sharedVisuals) {
          const thumb = a.thumb_url || (a.kind === 'image' ? a.url : '');
          grid.appendChild(this._createCard({
            title: a.name,
            meta: `${a.kind.toUpperCase()} • ${a.source_module}`,
            thumbHtml: thumb ? `<img src="${thumb}" alt="">` : '<span>🎬</span>',
            dragPayload: { type: 'shared_asset', asset: a },
            onAdd: () => this.handlers.onInsertSharedAsset?.(a, this.insertMode),
          }));
        }
        this.contentEl.appendChild(grid);
      }

      // Demo Clips
      const samples = this.getSamples().filter((s) => this._match(s.title));
      const shdr = document.createElement('div');
      shdr.className = 'ins-sec-hdr';
      shdr.textContent = 'Studio Demo Clips';
      this.contentEl.appendChild(shdr);
      const sgrid = document.createElement('div');
      sgrid.className = 'ins-grid-2';
      for (const s of samples) {
        sgrid.appendChild(this._createCard({
          title: s.title,
          meta: `${s.duration_sec}s • WebM`,
          thumbHtml: '<span>▶</span>',
          dragPayload: { type: 'sample_video', sample: s },
          onAdd: () => this.handlers.onInsertSample?.(s, this.insertMode),
        }));
      }
      this.contentEl.appendChild(sgrid);
      return;
    }

    if (this.activeTab === 'audio') {
      const top = document.createElement('div');
      top.className = 'ins-action-block';
      top.innerHTML = `
        <div class="ins-btn-row">
          <button type="button" class="ins-btn primary" data-act="upload-aud">+ Upload Audio</button>
          <button type="button" class="ins-btn danger" data-act="vo">● Voiceover</button>
        </div>
        <button type="button" class="ins-btn full" data-act="add-aud-trk">+ Add Audio Track</button>
      `;
      top.querySelector('[data-act="upload-aud"]').addEventListener('click', () => this.handlers.onUploadAudio?.());
      top.querySelector('[data-act="vo"]').addEventListener('click', () => this.handlers.onToggleVoiceover?.());
      top.querySelector('[data-act="add-aud-trk"]').addEventListener('click', () => this.handlers.onAddTrack?.('audio'));
      this.contentEl.appendChild(top);

      // Shared Audio Assets from /vocal/
      const sharedAud = this.sharedAssets.filter((a) => a.kind === 'audio' && this._match(a.name));
      if (sharedAud.length) {
        const h = document.createElement('div');
        h.className = 'ins-sec-hdr';
        h.textContent = `Audio Studio Assets (${sharedAud.length})`;
        this.contentEl.appendChild(h);
        for (const a of sharedAud) {
          this.contentEl.appendChild(this._createCard({
            title: a.name,
            meta: `${(a.metadata?.duration_sec || 0).toFixed(1)}s • ${a.source_module}`,
            thumbHtml: '<span style="color:#14B8A6">♫</span>',
            accentClass: 'is-audio',
            dragPayload: { type: 'shared_audio', asset: a },
            onAdd: () => this.handlers.onInsertSharedAudio?.(a),
          }));
        }
      }

      const bh = document.createElement('div');
      bh.className = 'ins-sec-hdr';
      bh.textContent = 'Background Music (BGM)';
      this.contentEl.appendChild(bh);
      for (const b of BUILTIN_BGM_TRACKS.filter((x) => this._match(x.name))) {
        this.contentEl.appendChild(this._createCard({
          title: b.name,
          meta: `${b.bpm} BPM • ${b.duration}s`,
          thumbHtml: '<span style="color:#14B8A6">♪</span>',
          accentClass: 'is-audio',
          dragPayload: { type: 'bgm', id: b.id },
          onAdd: () => this.handlers.onInsertBgm?.(b.id),
        }));
      }

      const sfxh = document.createElement('div');
      sfxh.className = 'ins-sec-hdr';
      sfxh.textContent = 'Sound Effects (SFX Track)';
      this.contentEl.appendChild(sfxh);
      for (const s of BUILTIN_SFX_TRACKS.filter((x) => this._match(x.name))) {
        this.contentEl.appendChild(this._createCard({
          title: s.name,
          meta: `${s.duration}s • SFX`,
          thumbHtml: '<span style="color:#22C55E">✦</span>',
          accentClass: 'is-audio',
          dragPayload: { type: 'sfx', id: s.id },
          onAdd: () => this.handlers.onInsertSfx?.(s.id),
        }));
      }
      return;
    }

    if (this.activeTab === 'text') {
      const top = document.createElement('div');
      top.className = 'ins-action-block';
      top.innerHTML = `
        <div class="ins-btn-row">
          <button type="button" class="ins-btn primary" data-act="add-title">+ Add Title</button>
          <button type="button" class="ins-btn" data-act="add-body">+ Plain Text</button>
        </div>
        <button type="button" class="ins-btn accent full" data-act="auto-cap">✦ Auto Captions (Sync Voice)</button>
      `;
      top.querySelector('[data-act="add-title"]').addEventListener('click', () => this.handlers.onAddText?.('HEADLINE TITLE', { fontSize: 60, bold: true }));
      top.querySelector('[data-act="add-body"]').addEventListener('click', () => this.handlers.onAddText?.('Subtitle text here', { fontSize: 36, bold: false }));
      top.querySelector('[data-act="auto-cap"]').addEventListener('click', () => this.handlers.onAutoCaptions?.());
      this.contentEl.appendChild(top);

      const h = document.createElement('div');
      h.className = 'ins-sec-hdr';
      h.textContent = 'Text Templates';
      this.contentEl.appendChild(h);
      for (const tpl of TEXT_TEMPLATES.filter((x) => this._match(x.name))) {
        this.contentEl.appendChild(this._createCard({
          title: tpl.name,
          meta: tpl.content,
          thumbHtml: '<span style="color:#A855F7;font-weight:800">Aa</span>',
          accentClass: 'is-text',
          dragPayload: { type: 'text', content: tpl.content, stylePatch: tpl.stylePatch },
          onAdd: () => this.handlers.onAddText?.(tpl.content, tpl.stylePatch),
        }));
      }
      return;
    }

    if (this.activeTab === 'stickers') {
      const h = document.createElement('div');
      h.className = 'ins-sec-hdr';
      h.textContent = 'Stickers, Shapes & Blur Box';
      this.contentEl.appendChild(h);
      const grid = document.createElement('div');
      grid.className = 'ins-grid-2';
      for (const st of STICKERS.filter((x) => this._match(x.name))) {
        grid.appendChild(this._createCard({
          title: st.name,
          meta: st.shape.toUpperCase(),
          thumbHtml: `<span style="font-size:20px;color:${st.color || '#F59E0B'}">${st.content}</span>`,
          accentClass: 'is-sticker',
          dragPayload: { type: 'sticker', sticker: st },
          onAdd: () => this.handlers.onAddSticker?.(st),
        }));
      }
      this.contentEl.appendChild(grid);
      return;
    }

    if (this.activeTab === 'effects') {
      const h = document.createElement('div');
      h.className = 'ins-sec-hdr';
      h.textContent = 'Adjustment Effect Clips (FX Track)';
      this.contentEl.appendChild(h);
      for (const p of VIRAL_PRESETS.filter((x) => this._match(x.name))) {
        this.contentEl.appendChild(this._createCard({
          title: p.name,
          meta: `FX Clip • ${p.tag}`,
          thumbHtml: `<span style="display:block;width:100%;height:100%;background:${p.swatch};border-radius:5px"></span>`,
          accentClass: 'is-fx',
          dragPayload: { type: 'effect', preset: p },
          onAdd: () => this.handlers.onAddEffect?.(p),
        }));
      }
      return;
    }

    if (this.activeTab === 'transitions') {
      const durBox = document.createElement('div');
      durBox.className = 'ins-action-block';
      durBox.innerHTML = `<label class="ins-dur-row">Duration <input id="ins-trans-dur" type="range" min="0.2" max="2.0" step="0.1" value="${this.transDur}"><span id="ins-trans-dur-val">${this.transDur.toFixed(1)}s</span></label>`;
      const sl = durBox.querySelector('input');
      const out = durBox.querySelector('span');
      sl.addEventListener('input', () => {
        this.transDur = Number(sl.value);
        out.textContent = `${this.transDur.toFixed(1)}s`;
      });
      this.contentEl.appendChild(durBox);

      const h = document.createElement('div');
      h.className = 'ins-sec-hdr';
      h.textContent = 'Apply to Selected Clip';
      this.contentEl.appendChild(h);
      for (const tr of TRANSITIONS.filter((x) => this._match(x.name))) {
        this.contentEl.appendChild(this._createCard({
          title: tr.name,
          meta: tr.desc,
          thumbHtml: '<span style="color:#4F7CFF">⇄</span>',
          onAdd: () => this.handlers.onApplyTransition?.(tr.id, this.transDur),
        }));
      }
      return;
    }

    if (this.activeTab === 'ai') {
      const items = [
        { title: 'Meitu Face & Body Retouch', meta: '468-pt tracking + Mesh Warp', icon: '✿', fn: () => this.handlers.onOpenInspectorTab?.('beauty') },
        { title: 'AI Object Erase & Tracking', meta: 'Brush + Farneback flow inpaint', icon: '✎', fn: () => this.handlers.onOpenInspectorTab?.('ai') },
        { title: 'Auto Cutout & Replace BG', meta: 'Real-time segmentation / MP4', icon: '◈', fn: () => this.handlers.onOpenInspectorTab?.('ai') },
        { title: 'AI Video Generator Studio', meta: 'Talking Photo • I2V • Auto Story', icon: '✦', fn: () => { window.location.href = '../ai-video/'; } },
        { title: 'Photo 3D Darkroom', meta: 'Relight, Upscale, Outpaint 9:16', icon: '◐', fn: () => { window.location.href = '../photo/'; } },
        { title: 'Voice & TTS Studio', meta: 'Mic, Silence Cut, Pitch, AI TTS', icon: '♫', fn: () => { window.location.href = '../vocal/'; } },
      ];
      for (const it of items) {
        this.contentEl.appendChild(this._createCard({
          title: it.title,
          meta: it.meta,
          thumbHtml: `<span style="color:#4F7CFF;font-size:17px">${it.icon}</span>`,
          onAdd: it.fn,
        }));
      }
    }
  }
}
