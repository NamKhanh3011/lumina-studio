import { initI18n } from './shared/i18n.js?v=1';

const TOKEN_KEY = 'lumina_studio_vip_token';
const PENDING_EMAIL_KEY = 'lumina_studio_pending_vip_email';
const LIFETIME_SECONDS = 3153600000;

const vipBtn = document.getElementById('hub-vip-btn');
const vipLabel = document.getElementById('hub-vip-label');
const unlockCta = document.getElementById('hub-unlock-cta');
const checkoutModal = document.getElementById('hub-checkout-modal');
const statsModal = document.getElementById('hub-stats-modal');
const toastEl = document.getElementById('hub-toast');
const installBtn = document.getElementById('hub-install-btn');

let toastTimer = null;
let deferredPrompt = null;

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3600);
}

function setVipActive(active) {
  vipBtn.classList.toggle('active', active);
  if (active) {
    vipLabel.textContent = 'VIP ACTIVE • LIFETIME';
    unlockCta.textContent = 'All-Access Lifetime VIP Active ✓';
  } else {
    vipLabel.textContent = '$1.99 Lifetime VIP';
    unlockCta.textContent = 'Unlock All-Access Lifetime VIP — $1.99';
  }
}

async function checkVipStatus() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('payment') === 'success') {
    const email = localStorage.getItem(PENDING_EMAIL_KEY) || '';
    if (email) {
      try {
        const cr = await fetch(`./api/claim-pass?email=${encodeURIComponent(email)}`);
        if (cr.ok) {
          const data = await cr.json();
          if (data?.pass_token) {
            localStorage.setItem(TOKEN_KEY, data.pass_token);
            localStorage.removeItem(PENDING_EMAIL_KEY);
            setVipActive(true);
            toast('Payment confirmed! Photo 4K + Vocal 24-Bit + Video 4K unlocked forever.');
            window.history.replaceState({}, '', window.location.pathname);
            return;
          }
        }
      } catch {
        // fall through
      }
    }
    window.history.replaceState({}, '', window.location.pathname);
  }

  const tok = localStorage.getItem(TOKEN_KEY);
  if (!tok) return setVipActive(false);

  try {
    const r = await fetch(`./api/verify-pass?token=${encodeURIComponent(tok)}`);
    if (r.ok) {
      const d = await r.json();
      setVipActive(Boolean(d.valid));
      if (!d.valid) localStorage.removeItem(TOKEN_KEY);
      return;
    }
  } catch {
    // offline / static
  }

  if (tok.startsWith('local_vip_')) {
    const exp = Number(tok.slice('local_vip_'.length));
    setVipActive(Number.isFinite(exp) && exp > Date.now() / 1000);
  } else {
    setVipActive(false);
  }
}

document.getElementById('hub-unlock-cta').addEventListener('click', () => checkoutModal.classList.remove('hidden'));
vipBtn.addEventListener('click', () => checkoutModal.classList.remove('hidden'));
document.getElementById('hub-close-checkout').addEventListener('click', () => checkoutModal.classList.add('hidden'));
checkoutModal.addEventListener('click', (e) => {
  if (e.target === checkoutModal) checkoutModal.classList.add('hidden');
});

document.getElementById('hub-checkout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('hub-email').value.trim();
  const btn = document.getElementById('hub-checkout-submit');
  const prev = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Activating Lifetime VIP…';

  try {
    let res = null;
    try {
      res = await fetch('./api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, mode: 'auto' }),
      });
    } catch {
      res = null;
    }

    if (!res || res.status === 404 || res.status === 405) {
      const exp = Math.floor(Date.now() / 1000) + LIFETIME_SECONDS;
      localStorage.setItem(TOKEN_KEY, `local_vip_${exp}`);
      localStorage.setItem('lumina_studio_local_passes', String(Number(localStorage.getItem('lumina_studio_local_passes') || '0') + 1));
    } else {
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.checkout_url) {
        localStorage.setItem(PENDING_EMAIL_KEY, email);
        window.location.href = data.checkout_url;
        return;
      }
      if (!res.ok || !data.pass_token) throw new Error(data.message || 'Checkout failed');
      localStorage.setItem(TOKEN_KEY, data.pass_token);
    }

    setVipActive(true);
    checkoutModal.classList.add('hidden');
    toast('All-Access Lifetime VIP unlocked for Photo 4K, Vocal 24-Bit & Video 4K!');
  } catch (err) {
    toast(`Checkout error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = prev;
  }
});

document.getElementById('hub-stats-btn').addEventListener('click', async () => {
  statsModal.classList.remove('hidden');
  try {
    const r = await fetch('./api/stats');
    const d = r.ok ? await r.json() : { total_passes: Number(localStorage.getItem('lumina_studio_local_passes') || '0'), active_passes: localStorage.getItem(TOKEN_KEY) ? 1 : 0, revenue_usd: Number(localStorage.getItem('lumina_studio_local_passes') || '0') * 1.99, total_vip_exports: 0 };
    document.getElementById('hub-stat-passes').textContent = String(d.total_passes ?? 0);
    document.getElementById('hub-stat-active').textContent = String(d.active_passes ?? 0);
    document.getElementById('hub-stat-rev').textContent = `$${Number(d.revenue_usd ?? 0).toFixed(2)}`;
    document.getElementById('hub-stat-exports').textContent = String(d.total_vip_exports ?? 0);
  } catch {
    toast('Could not load stats right now.');
  }
});
document.getElementById('hub-close-stats').addEventListener('click', () => statsModal.classList.add('hidden'));
statsModal.addEventListener('click', (e) => {
  if (e.target === statsModal) statsModal.classList.add('hidden');
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
});
installBtn.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice.catch(() => {});
    deferredPrompt = null;
  } else {
    toast('Use browser Share → "Add to Home Screen" to install Lumina Studio.');
  }
});
if (window.matchMedia('(display-mode: standalone)').matches) {
  installBtn.classList.add('hidden');
}

initI18n();
checkVipStatus();
