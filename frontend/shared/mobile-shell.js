/**
 * Lumina3D — Mobile Native App Shell Controller
 * - Detects active route & tags <body> (is-hub, is-photo, is-vocal, is-video, is-ai-video, is-deconstruct)
 * - Mounts fixed 5-tab Bottom Navigation Bar (.lumina-mobile-nav) on all sub-apps (< 768px)
 * - Attaches interactive Bottom Sheet expand/collapse handle onto Photo/Video docks
 * - Subtle haptic tap feedback on mobile (navigator.vibrate / Capacitor Haptics ready)
 */

function detectRouteKey() {
  const p = (window.location.pathname || '/').toLowerCase();
  if (p.includes('/photo')) return 'photo';
  if (p.includes('/vocal')) return 'vocal';
  if (p.includes('/video')) return 'video';
  if (p.includes('/ai-video')) return 'ai-video';
  if (p.includes('/deconstruct')) return 'deconstruct';
  return 'hub';
}

function triggerHaptic() {
  try {
    if (window.Capacitor?.Plugins?.Haptics?.impact) {
      window.Capacitor.Plugins.Haptics.impact({ style: 'LIGHT' });
    } else if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(8);
    }
  } catch { /* ignore */ }
}

function mountMobileBottomNav(routeKey) {
  if (routeKey === 'hub' || document.getElementById('lumina-mobile-nav')) return;
  const nav = document.createElement('nav');
  nav.id = 'lumina-mobile-nav';
  nav.className = 'lumina-mobile-nav';
  nav.setAttribute('aria-label', 'Mobile studio navigation');

  const tabs = [
    {
      key: 'hub',
      label: 'Hub',
      href: '../',
      svg: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1z"/>',
    },
    {
      key: 'photo',
      label: 'Photo',
      href: '../photo/',
      svg: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/>',
    },
    {
      key: 'vocal',
      label: 'Vocal',
      href: '../vocal/',
      svg: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11.5a7 7 0 0 0 14 0"/><line x1="12" y1="18.5" x2="12" y2="21"/>',
    },
    {
      key: 'video',
      label: 'Video',
      href: '../video/',
      svg: '<rect x="2" y="5" width="15" height="14" rx="2"/><polygon points="22 7 17 12 22 17 22 7"/>',
    },
    {
      key: 'deconstruct',
      label: 'Vault',
      href: '../deconstruct/',
      svg: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    },
  ];

  nav.innerHTML = tabs.map((t) => {
    const isAct = t.key === routeKey || (routeKey === 'ai-video' && t.key === 'video');
    return `
      <a href="${t.href}" class="lmn-item${isAct ? ' active' : ''}" data-nav="${t.key}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.svg}</svg>
        <span>${t.label}</span>
      </a>
    `;
  }).join('');

  nav.querySelectorAll('.lmn-item').forEach((a) => {
    a.addEventListener('click', triggerHaptic);
  });
  document.body.appendChild(nav);
}

function attachBottomSheetHandles(routeKey) {
  const targetSel = routeKey === 'photo' ? '.control-dock' : (routeKey === 'video' ? '.right-dock' : '');
  if (!targetSel) return;
  const dock = document.querySelector(targetSel);
  if (!dock || dock.querySelector('.lumina-sheet-handle')) return;

  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'lumina-sheet-handle';
  handle.setAttribute('aria-label', 'Toggle tools panel');
  handle.addEventListener('click', () => {
    dock.classList.toggle('sheet-collapsed');
    triggerHaptic();
  });
  dock.prepend(handle);
}

function initMobileShell() {
  const routeKey = detectRouteKey();
  document.body.classList.add(`is-${routeKey}`);
  mountMobileBottomNav(routeKey);
  attachBottomSheetHandles(routeKey);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initMobileShell);
} else {
  initMobileShell();
}
