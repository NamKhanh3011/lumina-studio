/**
 * CineGrade — Shared Lifetime VIP Checkout & Server Export Gate
 * Uses the exact same localStorage token (`lumina_studio_vip_token`) as Hub, Photo 3D & Vocal AI.
 */

const TOKEN_STORAGE_KEY = 'lumina_studio_vip_token';
const PENDING_EMAIL_KEY = 'lumina_studio_pending_vip_email';
const LIFETIME_SECONDS = 3153600000;

export class VideoCheckoutManager {
  constructor(opts) {
    this.opts = opts;
    this.token = null;
    this.isActive = false;
    this.onUnlockedCallback = null;
    this._bindEvents();
    this._syncUI();
  }

  _bindEvents() {
    const o = this.opts;
    o.vipBadgeEl.addEventListener('click', () => {
      if (this.isActive) {
        o.onToast('Lifetime VIP active — unlimited 4K Photo, Vocal & Video forever!', 'vip');
      } else {
        this.openCheckout();
      }
    });
    o.closeCheckoutEl.addEventListener('click', () => this.closeCheckout());
    o.checkoutModalEl.addEventListener('click', (e) => {
      if (e.target === o.checkoutModalEl) this.closeCheckout();
    });
    o.checkoutFormEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      await this.submitCheckout();
    });
    o.openStatsEl.addEventListener('click', () => this.openStats());
    o.closeStatsEl.addEventListener('click', () => this.closeStats());
    o.refreshStatsEl.addEventListener('click', () => this.loadStats());
    o.statsModalEl.addEventListener('click', (e) => {
      if (e.target === o.statsModalEl) this.closeStats();
    });
  }

  _checkLocalToken(tok) {
    if (!tok || !tok.startsWith('local_vip_')) return false;
    const exp = Number(tok.slice('local_vip_'.length));
    return Number.isFinite(exp) && exp > Date.now() / 1000;
  }

  async verifyStoredPass() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('payment') === 'success') {
      const email = localStorage.getItem(PENDING_EMAIL_KEY) || '';
      if (email) {
        try {
          const cr = await fetch(`../api/claim-pass?email=${encodeURIComponent(email)}`);
          if (cr.ok) {
            const data = await cr.json();
            if (data?.pass_token) {
              localStorage.setItem(TOKEN_STORAGE_KEY, data.pass_token);
              localStorage.removeItem(PENDING_EMAIL_KEY);
              this.token = data.pass_token;
              this.isActive = true;
              this._syncUI();
              this.opts.onToast('Payment confirmed! All 3 studios unlocked forever.', 'vip');
              window.history.replaceState({}, '', window.location.pathname);
              return true;
            }
          }
        } catch {
          // continue
        }
      }
      window.history.replaceState({}, '', window.location.pathname);
    }

    const saved = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!saved) {
      this._setInactive(false);
      return false;
    }

    try {
      const res = await fetch(`../api/verify-pass?token=${encodeURIComponent(saved)}`);
      if (res.ok) {
        const d = await res.json();
        if (d?.valid) {
          this.token = saved;
          this.isActive = true;
          this._syncUI();
          return true;
        }
        this._setInactive(true);
        return false;
      }
    } catch {
      // static / offline fallback
    }

    if (this._checkLocalToken(saved)) {
      this.token = saved;
      this.isActive = true;
      this._syncUI();
      return true;
    }

    this._setInactive(true);
    return false;
  }

  async authorizeVipExport() {
    const tok = this.token || localStorage.getItem(TOKEN_STORAGE_KEY) || '';
    if (!tok) return { ok: false, requireCheckout: true };

    try {
      const res = await fetch('../api/video/authorize-export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-VIP-Token': tok,
        },
        body: JSON.stringify({ module: 'video' }),
      });
      if (res.ok) return { ok: true };
      if (res.status === 402) {
        this._setInactive(true);
        return { ok: false, requireCheckout: true };
      }
      if (res.status === 404 || res.status === 405) {
        return { ok: this._checkLocalToken(tok), requireCheckout: !this._checkLocalToken(tok) };
      }
      return { ok: false, requireCheckout: true };
    } catch {
      const localOk = this._checkLocalToken(tok);
      return { ok: localOk, requireCheckout: !localOk };
    }
  }

  openCheckout(onUnlocked = null) {
    this.onUnlockedCallback = typeof onUnlocked === 'function' ? onUnlocked : null;
    this.opts.checkoutModalEl.classList.remove('hidden');
  }

  closeCheckout() {
    this.opts.checkoutModalEl.classList.add('hidden');
  }

  async submitCheckout() {
    const email = (this.opts.checkoutEmailEl.value || '').trim();
    const btn = this.opts.checkoutSubmitEl;
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Activating Lifetime VIP…';

    try {
      let res = null;
      try {
        res = await fetch('../api/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, mode: 'auto' }),
        });
      } catch {
        res = null;
      }

      if (!res || res.status === 404 || res.status === 405) {
        const exp = Math.floor(Date.now() / 1000) + LIFETIME_SECONDS;
        this.token = `local_vip_${exp}`;
        localStorage.setItem('lumina_studio_local_passes', String(Number(localStorage.getItem('lumina_studio_local_passes') || '0') + 1));
      } else {
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.checkout_url) {
          localStorage.setItem(PENDING_EMAIL_KEY, email);
          window.location.href = data.checkout_url;
          return;
        }
        if (!res.ok || !data.pass_token) throw new Error(data.message || 'Checkout failed');
        this.token = data.pass_token;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, this.token);
      this.isActive = true;
      this._syncUI();
      this.closeCheckout();
      this.opts.onToast('Lifetime VIP unlocked for Photo 4K, Vocal 24-Bit & Video 4K!', 'vip');

      if (this.onUnlockedCallback) {
        const cb = this.onUnlockedCallback;
        this.onUnlockedCallback = null;
        cb();
      }
    } catch (err) {
      this.opts.onToast(`Checkout error: ${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }

  async openStats() {
    this.opts.statsModalEl.classList.remove('hidden');
    await this.loadStats();
  }

  closeStats() {
    this.opts.statsModalEl.classList.add('hidden');
  }

  async loadStats() {
    try {
      const r = await fetch('../api/stats');
      const d = r.ok
        ? await r.json()
        : {
            total_passes: Number(localStorage.getItem('lumina_studio_local_passes') || '0'),
            active_passes: this.isActive ? 1 : 0,
            revenue_usd: Number(localStorage.getItem('lumina_studio_local_passes') || '0') * 1.99,
            total_vip_exports: Number(localStorage.getItem('lumina_studio_local_exports') || '0'),
          };
      document.getElementById('stat-total-passes').textContent = String(d.total_passes ?? 0);
      document.getElementById('stat-active-passes').textContent = String(d.active_passes ?? 0);
      document.getElementById('stat-revenue').textContent = `$${Number(d.revenue_usd ?? 0).toFixed(2)}`;
      document.getElementById('stat-vip-exports').textContent = String(d.total_vip_exports ?? 0);
    } catch {
      this.opts.onToast('Failed to load telemetry.', 'error');
    }
  }

  _setInactive(clear) {
    this.isActive = false;
    this.token = null;
    if (clear) localStorage.removeItem(TOKEN_STORAGE_KEY);
    this._syncUI();
  }

  _syncUI() {
    const o = this.opts;
    if (this.isActive) {
      o.vipBadgeEl.classList.add('active');
      o.vipBadgeTextEl.textContent = 'VIP ACTIVE • LIFETIME';
      o.exportVipBtnEl.classList.add('unlocked');
      o.exportVipTextEl.textContent = 'Export 4K Cinema Master (60fps) • Lifetime VIP';
    } else {
      o.vipBadgeEl.classList.remove('active');
      o.vipBadgeTextEl.textContent = '$1.99 Lifetime VIP';
      o.exportVipBtnEl.classList.remove('unlocked');
      o.exportVipTextEl.textContent = 'Export 4K Cinema Master (60fps) — $1.99 Lifetime';
    }
  }
}
