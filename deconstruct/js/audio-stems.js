/**
 * Agent 2 — Multi-Stem Web Audio Mixer, Beat Detector & Waveform Renderer
 * Plays 4 synchronized stem WAV AudioBuffers with real Solo / Mute / Volume controls.
 * For uploaded local MP4s, also provides real-time 4-band filtered preview stems + energy-flux Beat Grid.
 */

export function computePeaksFromBuffer(audioBuffer, bars = 120) {
  const ch = audioBuffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / bars));
  const out = [];
  let maxP = 0.001;
  for (let i = 0; i < bars; i++) {
    let pk = 0;
    const s0 = i * step;
    const s1 = Math.min(ch.length, s0 + step);
    for (let j = s0; j < s1; j += 2) {
      const a = Math.abs(ch[j]);
      if (a > pk) pk = a;
    }
    out.push(pk);
    if (pk > maxP) maxP = pk;
  }
  return out.map((v) => Number((v / maxP).toFixed(3)));
}

export function detectBeatsFromBuffer(audioBuffer) {
  const sr = audioBuffer.sampleRate;
  const ch = audioBuffer.getChannelData(0);
  const win = Math.floor(sr * 0.05);
  const energies = [];
  for (let i = 0; i + win < ch.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j += 2) sum += ch[j] * ch[j];
    energies.push(Math.sqrt(sum / (win / 2)));
  }
  const avg = energies.reduce((a, b) => a + b, 0) / Math.max(1, energies.length);
  const beats = [];
  let lastT = -1;
  for (let i = 1; i < energies.length - 1; i++) {
    const t = i * 0.05;
    if (energies[i] > avg * 1.35 && energies[i] >= energies[i - 1] && energies[i] >= energies[i + 1] && (t - lastT) > 0.34) {
      beats.push(Number(t.toFixed(2)));
      lastT = t;
    }
  }
  let bpm = 100;
  if (beats.length >= 3) {
    const diffs = [];
    for (let i = 1; i < beats.length; i++) diffs.push(beats[i] - beats[i - 1]);
    diffs.sort((a, b) => a - b);
    const med = diffs[Math.floor(diffs.length / 2)] || 0.6;
    bpm = Math.max(60, Math.min(180, Math.round(60 / med)));
  }
  return { bpm, beats };
}

export function drawStemWaveform(canvas, peaks, color = '#4F7CFF', beatTimes = [], duration = 12) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#0C0E12';
  ctx.fillRect(0, 0, w, h);

  // Beat grid ticks
  if (Array.isArray(beatTimes) && duration > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    for (const bt of beatTimes) {
      const bx = (bt / duration) * w;
      if (bx >= 0 && bx <= w) ctx.fillRect(bx, 0, 1, h);
    }
  }

  if (!Array.isArray(peaks) || !peaks.length) return;
  const bw = w / peaks.length;
  ctx.fillStyle = color;
  for (let i = 0; i < peaks.length; i++) {
    const amp = Math.max(0.06, peaks[i]);
    const bh = amp * (h - 6);
    ctx.fillRect(i * bw, (h - bh) / 2, Math.max(1.2, bw - 0.8), bh);
  }
}

export class StemMixer {
  constructor() {
    this.ctx = null;
    this.stems = []; // { id, buffer, volume, muted, solo, gainNode, sourceNode }
    this.playing = false;
    this.startCtxTime = 0;
    this.offsetSec = 0;
  }

  ensureCtx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  async loadStemUrls(stemList) {
    this.stop();
    this.ensureCtx();
    const loaded = [];
    for (const s of stemList) {
      let buffer = null;
      let peaks = s.peaks || [];
      if (s.url) {
        try {
          const resp = await fetch(s.url);
          if (resp.ok) {
            const arr = await resp.arrayBuffer();
            buffer = await this.ctx.decodeAudioData(arr.slice(0));
            if (!peaks.length) peaks = computePeaksFromBuffer(buffer, 120);
          }
        } catch {
          buffer = null;
        }
      }
      loaded.push({ ...s, buffer, peaks, volume: 0.9, muted: false, solo: false, gainNode: null, sourceNode: null });
    }
    this.stems = loaded;
    return this.stems;
  }

  async buildLocalBandStemsFromFile(file) {
    this.stop();
    this.ensureCtx();
    const arr = await file.arrayBuffer();
    let decoded = null;
    try {
      decoded = await this.ctx.decodeAudioData(arr.slice(0));
    } catch {
      return { stems: [], bpm: 100, beats: [] };
    }
    const { bpm, beats } = detectBeatsFromBuffer(decoded);
    const peaks = computePeaksFromBuffer(decoded, 120);
    const specs = [
      { id: 'vocals', label: 'Vocals (Mid Band)', role: 'vocals', color: '#EC4899', filter: { type: 'bandpass', freq: 1400, q: 1.0 } },
      { id: 'music_bgm', label: 'Music / BGM', role: 'music_bgm', color: '#14B8A6', filter: { type: 'bandpass', freq: 620, q: 0.7 } },
      { id: 'drums_bass', label: 'Drums & Bass', role: 'drums_bass', color: '#F59E0B', filter: { type: 'lowpass', freq: 240, q: 0.9 } },
      { id: 'sfx_ambience', label: 'SFX / Ambience', role: 'sfx_ambience', color: '#4F7CFF', filter: { type: 'highpass', freq: 3400, q: 0.8 } },
    ];
    this.stems = specs.map((sp) => ({
      ...sp,
      buffer: decoded,
      peaks,
      duration_sec: Number(decoded.duration.toFixed(2)),
      volume: 0.85,
      muted: false,
      solo: false,
      gainNode: null,
      sourceNode: null,
    }));
    return { stems: this.stems, bpm, beats };
  }

  applyGains() {
    const anySolo = this.stems.some((s) => s.solo);
    for (const s of this.stems) {
      if (!s.gainNode || !this.ctx) continue;
      const audible = !s.muted && (!anySolo || s.solo);
      s.gainNode.gain.setTargetAtTime(audible ? s.volume : 0, this.ctx.currentTime, 0.02);
    }
  }

  play(fromSec = 0) {
    this.stop();
    if (!this.stems.length) return;
    this.ensureCtx();
    const anySolo = this.stems.some((s) => s.solo);
    this.offsetSec = Math.max(0, Number(fromSec) || 0);
    this.startCtxTime = this.ctx.currentTime;
    for (const s of this.stems) {
      if (!s.buffer) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = s.buffer;
      const gain = this.ctx.createGain();
      const audible = !s.muted && (!anySolo || s.solo);
      gain.gain.value = audible ? s.volume : 0;

      if (s.filter) {
        const biq = this.ctx.createBiquadFilter();
        biq.type = s.filter.type;
        biq.frequency.value = s.filter.freq;
        biq.Q.value = s.filter.q;
        src.connect(biq);
        biq.connect(gain);
      } else {
        src.connect(gain);
      }
      gain.connect(this.ctx.destination);
      const off = Math.min(Math.max(0, s.buffer.duration - 0.05), this.offsetSec);
      src.start(0, off);
      s.sourceNode = src;
      s.gainNode = gain;
    }
    this.playing = true;
  }

  stop() {
    for (const s of this.stems) {
      if (s.sourceNode) {
        try { s.sourceNode.stop(); } catch { /* ignore */ }
        s.sourceNode = null;
      }
      s.gainNode = null;
    }
    this.playing = false;
  }
}
