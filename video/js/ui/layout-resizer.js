/**
 * Lumina Studio Pro NLE — Resizable 4-Region Split Pane Controller
 * Allows smooth pointer-capture dragging of Left Insertion Dock, Right Inspector,
 * and Bottom Multi-Track Timeline height with persisted widths/heights.
 */

const LS_KEY = 'lumina_nle_layout_v1';

export function initLayoutResizers({
  shellEl,
  leftSplitterEl,
  rightSplitterEl,
  bottomSplitterEl,
}) {
  if (!shellEl) return;

  const saved = (() => {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { return {}; }
  })();
  const dims = {
    leftW: Number(saved.leftW) || 292,
    rightW: Number(saved.rightW) || 324,
    bottomH: Number(saved.bottomH) || 268,
  };

  function apply() {
    shellEl.style.setProperty('--left-w', `${Math.max(230, Math.min(440, dims.leftW))}px`);
    shellEl.style.setProperty('--right-w', `${Math.max(268, Math.min(440, dims.rightW))}px`);
    shellEl.style.setProperty('--bottom-h', `${Math.max(196, Math.min(460, dims.bottomH))}px`);
  }

  function persist() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(dims)); } catch { /* ignore */ }
  }

  function bindSplitter(el, onDelta) {
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.classList.add('dragging');
      el.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startY = e.clientY;
      const initLeft = dims.leftW;
      const initRight = dims.rightW;
      const initBottom = dims.bottomH;

      const onMove = (ev) => {
        onDelta(ev.clientX - startX, ev.clientY - startY, initLeft, initRight, initBottom);
        apply();
      };
      const onUp = () => {
        el.classList.remove('dragging');
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        persist();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  bindSplitter(leftSplitterEl, (dx, _dy, il) => { dims.leftW = il + dx; });
  bindSplitter(rightSplitterEl, (dx, _dy, _il, ir) => { dims.rightW = ir - dx; });
  bindSplitter(bottomSplitterEl, (_dx, dy, _il, _ir, ib) => { dims.bottomH = ib - dy; });

  apply();
}
