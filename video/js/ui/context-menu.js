/**
 * Lumina Studio Pro NLE — Right-Click Context Menu, Transition Seam Popover & Hotkeys Modal
 */

const TRANSITION_CHOICES = [
  { id: 'none', label: 'Hard Cut (None)' },
  { id: 'crossfade', label: 'Crossfade Dissolve' },
  { id: 'wipe', label: 'Cinema Wipe' },
  { id: 'zoom', label: 'Zoom Snap' },
  { id: 'flash', label: 'White Flash' },
];

export class ContextMenuController {
  /**
   * @param {{ menuEl: HTMLElement, transPopEl: HTMLElement, hotkeysModalEl: HTMLElement, handlers: Record<string, Function> }} opts
   */
  constructor({ menuEl, transPopEl, hotkeysModalEl, handlers }) {
    this.menuEl = menuEl;
    this.transPopEl = transPopEl;
    this.hotkeysModalEl = hotkeysModalEl;
    this.handlers = handlers || {};

    window.addEventListener('pointerdown', (e) => {
      if (this.menuEl && !this.menuEl.contains(e.target)) this.hideAll();
      if (this.transPopEl && !this.transPopEl.contains(e.target) && !e.target.closest?.('.tl-trans-btn')) {
        this.transPopEl.classList.add('hidden');
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.hideAll();
        this.hotkeysModalEl?.classList.add('hidden');
      }
    });
  }

  hideAll() {
    this.menuEl?.classList.add('hidden');
    this.transPopEl?.classList.add('hidden');
  }

  openClipMenu(clientX, clientY, clip, track) {
    if (!this.menuEl || !clip) return;
    this.transPopEl?.classList.add('hidden');
    const items = [
      { id: 'split', label: 'Split at Playhead', key: 'S' },
      { id: 'copy', label: 'Copy Clip', key: 'Ctrl+C' },
      { id: 'duplicate', label: 'Duplicate', key: '' },
      ...(clip.kind === 'video' ? [
        { id: 'extract_audio', label: 'Detach / Extract Audio', key: '' },
        { id: 'freeze', label: 'Freeze Frame at Playhead', key: '' },
      ] : []),
      { id: 'sep' },
      { id: 'delete', label: track?.locked ? 'Track Locked' : 'Delete Clip', key: 'Del', danger: true, disabled: Boolean(track?.locked) },
    ];

    this.menuEl.innerHTML = items.map((it) => {
      if (it.id === 'sep') return '<div class="ctx-sep"></div>';
      return `<button type="button" class="ctx-item ${it.danger ? 'danger' : ''}" data-act="${it.id}" ${it.disabled ? 'disabled' : ''}><span>${it.label}</span><kbd>${it.key}</kbd></button>`;
    }).join('');

    this.menuEl.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.act;
        this.hideAll();
        this.handlers.onClipAction?.(act, clip.id);
      });
    });

    const x = Math.min(window.innerWidth - 220, Math.max(8, clientX));
    const y = Math.min(window.innerHeight - 250, Math.max(8, clientY));
    this.menuEl.style.left = `${x}px`;
    this.menuEl.style.top = `${y}px`;
    this.menuEl.classList.remove('hidden');
  }

  openTransitionPopover(clientX, clientY, clip) {
    if (!this.transPopEl || !clip) return;
    this.menuEl?.classList.add('hidden');
    const cur = clip.transitionIn || 'none';
    const curDur = Number(clip.transitionDuration || 0.5);

    this.transPopEl.innerHTML = `
      <div class="tp-title">Transition into "${clip.name}"</div>
      <div class="tp-list">
        ${TRANSITION_CHOICES.map((c) => `<button type="button" class="tp-btn ${c.id === cur ? 'active' : ''}" data-tr="${c.id}">${c.label}</button>`).join('')}
      </div>
      <label class="tp-dur">Duration <input type="range" min="0.2" max="2.0" step="0.1" value="${curDur}"><span>${curDur.toFixed(1)}s</span></label>
    `;

    const sl = this.transPopEl.querySelector('input');
    const span = this.transPopEl.querySelector('.tp-dur span');
    sl.addEventListener('input', () => {
      const v = Number(sl.value);
      span.textContent = `${v.toFixed(1)}s`;
      this.handlers.onTransitionChange?.(clip.id, this.transPopEl.querySelector('.tp-btn.active')?.dataset.tr || cur, v);
    });
    this.transPopEl.querySelectorAll('[data-tr]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.transPopEl.querySelectorAll('[data-tr]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.handlers.onTransitionChange?.(clip.id, btn.dataset.tr, Number(sl.value));
      });
    });

    const x = Math.min(window.innerWidth - 230, Math.max(8, clientX - 100));
    const y = Math.min(window.innerHeight - 250, Math.max(8, clientY - 210));
    this.transPopEl.style.left = `${x}px`;
    this.transPopEl.style.top = `${y}px`;
    this.transPopEl.classList.remove('hidden');
  }

  toggleHotkeysModal(show = null) {
    if (!this.hotkeysModalEl) return;
    if (show === null) this.hotkeysModalEl.classList.toggle('hidden');
    else this.hotkeysModalEl.classList.toggle('hidden', !show);
  }
}
