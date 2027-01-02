/**
 * Lumina Studio Pro NLE — Multi-Track Web Audio Engine
 * Handles decoded AudioBuffers, real waveform peaks, per-clip volume (0–200%),
 * linearRampToValueAtTime Fade In/Out envelopes, 3 procedural studio BGM tracks,
 * Extract Audio from video clips, and Export Audio MediaStream mixing.
 */

function computePeaks(audioBuffer, numBars = 140) {
  const ch0 = audioBuffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(ch0.length / numBars));
  const peaks = [];
  let maxPeak = 0.001;
  for (let i = 0; i < numBars; i++) {
    const start = i * blockSize;
    const end = Math.min(ch0.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(ch0[j]);
      if (a > peak) peak = a;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return peaks.map((p) => Number((p / maxPeak).toFixed(3)));
}

function encodeWavFromBuffer(buffer) {
  const numCh = Math.min(2, buffer.numberOfChannels);
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const dataSize = len * numCh * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numCh * 2, true);
  view.setUint16(32, numCh * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

function createStudioImpulse(ctx, seconds = 1.1, decay = 2.6) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay) * 0.4;
    }
  }
  return buf;
}

export const BUILTIN_BGM_TRACKS = [
  { id: 'bgm_lofi', name: 'Lo-Fi Velvet Drift', bpm: 84, duration: 10.0, color: '#14B8A6' },
  { id: 'bgm_cyber', name: 'Cyber Neon Pulse', bpm: 118, duration: 10.0, color: '#3B82F6' },
  { id: 'bgm_cinema', name: 'Cinema Warm Pad', bpm: 72, duration: 10.0, color: '#8B5CF6' },
];

export const BUILTIN_SFX_TRACKS = [
  { id: 'sfx_whoosh', name: 'Whoosh Transition', duration: 0.75, color: '#10B981' },
  { id: 'sfx_pop', name: 'Clean UI Pop', duration: 0.28, color: '#22C55E' },
  { id: 'sfx_boom', name: 'Cinema Sub Boom', duration: 1.4, color: '#0EA5E9' },
  { id: 'sfx_shutter', name: 'Camera Shutter', duration: 0.32, color: '#14B8A6' },
  { id: 'sfx_riser', name: 'Tension Riser', duration: 1.8, color: '#6366F1' },
  { id: 'sfx_glitch', name: 'Digital Glitch Hit', duration: 0.45, color: '#EC4899' },
];

export class AudioMixer {
  constructor() {
    this.ctx = null;
    this.buffers = new Map(); // assetId -> AudioBuffer
    this.peaks = new Map();   // assetId -> number[]
    this.activeSources = new Map(); // clipId -> { src, gain }
    this.mediaElNodes = new Map(); // HTMLVideoElement -> MediaElementSourceNode
    this.masterGain = null;
    this.hpf = null;
    this.mudCut = null;
    this.presence = null;
    this.compressor = null;
    this.wetGain = null;
    this.exportDest = null;
    this.initialized = false;
    this.isPlaying = false;
    this.playAnchorWall = 0;
    this.playAnchorTimeline = 0;
  }

  ensureReady() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      const ctx = new AudioCtx();
      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 75;

      const mudCut = ctx.createBiquadFilter();
      mudCut.type = 'peaking';
      mudCut.frequency.value = 310;
      mudCut.Q.value = 1.2;
      mudCut.gain.value = -2.2;

      const presence = ctx.createBiquadFilter();
      presence.type = 'highshelf';
      presence.frequency.value = 3200;
      presence.gain.value = 2.0;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 14;
      comp.ratio.value = 3.2;

      const convolver = ctx.createConvolver();
      convolver.buffer = createStudioImpulse(ctx);

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1.0;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.0;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 1.0;

      const exportDest = ctx.createMediaStreamDestination();

      hpf.connect(mudCut);
      mudCut.connect(presence);
      presence.connect(comp);
      comp.connect(dryGain);
      dryGain.connect(masterGain);
      comp.connect(convolver);
      convolver.connect(wetGain);
      wetGain.connect(masterGain);
      masterGain.connect(ctx.destination);
      masterGain.connect(exportDest);

      this.ctx = ctx;
      this.hpf = hpf;
      this.mudCut = mudCut;
      this.presence = presence;
      this.compressor = comp;
      this.wetGain = wetGain;
      this.masterGain = masterGain;
      this.exportDest = exportDest;
      this.initialized = true;
      return true;
    } catch {
      return false;
    }
  }

  attachVideoElement(videoEl) {
    if (!this.ensureReady() || !videoEl || this.mediaElNodes.has(videoEl)) return;
    try {
      const node = this.ctx.createMediaElementSource(videoEl);
      node.connect(this.hpf);
      this.mediaElNodes.set(videoEl, node);
    } catch {
      // Element already connected or blocked by CORS
    }
  }

  applyMasterParams({ voiceClean = 0.55, voiceBoost = 0.4, studioReverb = false } = {}) {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.hpf.frequency.setTargetAtTime(45 + voiceClean * 75, t, 0.04);
    this.mudCut.gain.setTargetAtTime(-voiceClean * 5.0, t, 0.04);
    this.compressor.threshold.setTargetAtTime(-8 - voiceClean * 18, t, 0.04);
    this.presence.gain.setTargetAtTime(voiceBoost * 6.5, t, 0.04);
    this.wetGain.gain.setTargetAtTime(studioReverb ? 0.16 : 0.0, t, 0.06);
  }

  async decodeFile(file, assetId) {
    this.ensureReady();
    const arr = await file.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arr.slice(0));
    const peaks = computePeaks(audioBuffer, 140);
    this.buffers.set(assetId, audioBuffer);
    this.peaks.set(assetId, peaks);
    return {
      id: assetId,
      name: file.name,
      duration: Number(audioBuffer.duration.toFixed(3)),
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      peaks,
      url: URL.createObjectURL(file),
      kind: 'audio',
    };
  }

  async decodeUrl(url, assetId, name = 'Audio Track') {
    this.ensureReady();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch audio: ${res.status}`);
    const arr = await res.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arr.slice(0));
    const peaks = computePeaks(audioBuffer, 140);
    this.buffers.set(assetId, audioBuffer);
    this.peaks.set(assetId, peaks);
    return {
      id: assetId,
      name,
      duration: Number(audioBuffer.duration.toFixed(3)),
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      peaks,
      url,
      kind: 'audio',
    };
  }

  async synthesizeBuiltinBgm(trackId) {
    this.ensureReady();
    const meta = BUILTIN_BGM_TRACKS.find((t) => t.id === trackId) || BUILTIN_BGM_TRACKS[0];
    const assetId = `builtin_${meta.id}`;
    if (this.buffers.has(assetId)) {
      const b = this.buffers.get(assetId);
      return {
        id: assetId,
        name: meta.name,
        duration: Number(b.duration.toFixed(3)),
        peaks: this.peaks.get(assetId) || [],
        colorTag: meta.color,
        kind: 'audio',
      };
    }

    const sr = 44100;
    const len = Math.floor(sr * meta.duration);
    const buf = this.ctx.createBuffer(2, len, sr);
    const chL = buf.getChannelData(0);
    const chR = buf.getChannelData(1);
    const beatDur = 60 / meta.bpm;

    const chords = meta.id === 'bgm_cyber'
      ? [[110, 164.81, 220, 261.63], [87.31, 130.81, 174.61, 220], [98, 146.83, 196, 246.94], [110, 164.81, 196, 261.63]]
      : meta.id === 'bgm_cinema'
        ? [[130.81, 196, 246.94, 329.63], [110, 164.81, 196, 261.63], [87.31, 130.81, 174.61, 220], [98, 146.83, 196, 293.66]]
        : [[146.83, 174.61, 220, 261.63], [130.81, 164.81, 196, 246.94], [110, 146.83, 174.61, 220], [98, 123.47, 164.81, 196]];

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const barIdx = Math.floor(t / (beatDur * 4)) % chords.length;
      const chord = chords[barIdx];
      const beatPhase = (t % beatDur) / beatDur;

      let padL = 0;
      let padR = 0;
      for (let k = 0; k < chord.length; k++) {
        const f = chord[k];
        const detune = (k - 1.5) * 0.0028;
        const wL = Math.sin(2 * Math.PI * f * (1 + detune) * t);
        const wR = Math.sin(2 * Math.PI * f * (1 - detune) * t);
        const shimmer = meta.id === 'bgm_cyber' ? 0.35 * Math.sin(4 * Math.PI * f * t) : 0;
        padL += (wL + shimmer) * 0.085;
        padR += (wR + shimmer) * 0.085;
      }

      // Warm bass + soft kick envelope on beats 0 & 2
      const beatInBar = Math.floor(t / beatDur) % 4;
      let kick = 0;
      if (meta.id === 'bgm_cyber' || beatInBar === 0 || beatInBar === 2) {
        const env = Math.exp(-beatPhase * (meta.id === 'bgm_cyber' ? 9.5 : 6.2));
        kick = Math.sin(2 * Math.PI * (52 + 85 * Math.exp(-beatPhase * 18)) * t) * env * (meta.id === 'bgm_cinema' ? 0.14 : 0.28);
      }

      // Gentle hi-hat tick
      let hat = 0;
      if (meta.id !== 'bgm_cinema') {
        const sub = (t % (beatDur * 0.5)) / (beatDur * 0.5);
        hat = (Math.random() * 2 - 1) * Math.exp(-sub * 26) * (meta.id === 'bgm_cyber' ? 0.06 : 0.03);
      }

      // Subtle master fade at edges
      const edge = Math.min(1, t / 0.15, (meta.duration - t) / 0.4);
      const l = (padL + kick + hat) * edge * 0.85;
      const r = (padR + kick + hat * 0.8) * edge * 0.85;
      chL[i] = Math.max(-0.98, Math.min(0.98, l));
      chR[i] = Math.max(-0.98, Math.min(0.98, r));
    }

    const peaks = computePeaks(buf, 140);
    const wavBlob = encodeWavFromBuffer(buf);
    this.buffers.set(assetId, buf);
    this.peaks.set(assetId, peaks);
    return {
      id: assetId,
      name: meta.name,
      duration: meta.duration,
      sampleRate: sr,
      channels: 2,
      peaks,
      colorTag: meta.color,
      url: URL.createObjectURL(wavBlob),
      kind: 'audio',
    };
  }

  getPeaks(assetId) {
    return this.peaks.get(assetId) || [];
  }

  async synthesizeBuiltinSfx(sfxId) {
    this.ensureReady();
    const meta = BUILTIN_SFX_TRACKS.find((s) => s.id === sfxId) || BUILTIN_SFX_TRACKS[0];
    const assetId = `builtin_${meta.id}`;
    if (this.buffers.has(assetId)) {
      const b = this.buffers.get(assetId);
      return {
        id: assetId,
        name: meta.name,
        duration: Number(b.duration.toFixed(3)),
        peaks: this.peaks.get(assetId) || [],
        colorTag: meta.color,
        kind: 'audio',
      };
    }

    const sr = 44100;
    const len = Math.max(1024, Math.floor(sr * meta.duration));
    const buf = this.ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const p = i / len;
      let val = 0;
      if (meta.id === 'sfx_whoosh') {
        const env = Math.sin(p * Math.PI);
        val = (Math.random() * 2 - 1) * env * 0.55 * (0.4 + 0.6 * Math.sin(2 * Math.PI * (140 + 480 * p) * t * 0.15));
      } else if (meta.id === 'sfx_pop') {
        const env = Math.exp(-p * 18);
        val = Math.sin(2 * Math.PI * (240 + 520 * (1 - p)) * t) * env * 0.85;
      } else if (meta.id === 'sfx_boom') {
        const env = Math.exp(-p * 3.8);
        val = (Math.sin(2 * Math.PI * (38 + 68 * Math.exp(-p * 12)) * t) + 0.18 * (Math.random() * 2 - 1) * Math.exp(-p * 14)) * env * 0.9;
      } else if (meta.id === 'sfx_shutter') {
        const burst = p < 0.18 ? Math.exp(-p * 28) : (p > 0.36 && p < 0.55 ? Math.exp(-(p - 0.36) * 30) : 0);
        val = (Math.random() * 2 - 1) * burst * 0.78;
      } else if (meta.id === 'sfx_riser') {
        const env = p * p;
        val = (Math.sin(2 * Math.PI * (110 + 980 * p * p) * t) * 0.55 + (Math.random() * 2 - 1) * 0.25) * env * 0.75;
      } else {
        const gate = Math.sin(p * Math.PI * 16) > 0 ? 1 : 0.25;
        val = (Math.sin(2 * Math.PI * (280 + 420 * ((i % 400) / 400)) * t) + 0.5 * (Math.random() * 2 - 1)) * gate * (1 - p) * 0.65;
      }
      L[i] = Math.max(-0.98, Math.min(0.98, val));
      R[i] = Math.max(-0.98, Math.min(0.98, val * (meta.id === 'sfx_whoosh' ? (0.4 + 0.6 * p) : 0.98)));
    }

    const peaks = computePeaks(buf, 80);
    const wavBlob = encodeWavFromBuffer(buf);
    this.buffers.set(assetId, buf);
    this.peaks.set(assetId, peaks);
    return {
      id: assetId,
      name: meta.name,
      duration: meta.duration,
      sampleRate: sr,
      channels: 2,
      peaks,
      colorTag: meta.color,
      url: URL.createObjectURL(wavBlob),
      kind: 'audio',
    };
  }

  async startVoiceoverCapture() {
    this.ensureReady();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not supported in this browser.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
    this._voStream = stream;
    this._voRecorder = rec;
    this._voChunks = chunks;
    rec.start(150);
    return true;
  }

  async stopVoiceoverCapture() {
    if (!this._voRecorder || this._voRecorder.state === 'inactive') return null;
    const rec = this._voRecorder;
    const stream = this._voStream;
    const chunks = this._voChunks;
    await new Promise((resolve) => {
      rec.onstop = resolve;
      rec.stop();
    });
    stream?.getTracks().forEach((t) => t.stop());
    this._voRecorder = null;
    this._voStream = null;
    this._voChunks = [];

    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const arr = await blob.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arr.slice(0));
    const assetId = `vo_${Date.now().toString(36)}`;
    const peaks = computePeaks(audioBuffer, 140);
    this.buffers.set(assetId, audioBuffer);
    this.peaks.set(assetId, peaks);
    return {
      id: assetId,
      name: `Voiceover ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      duration: Number(audioBuffer.duration.toFixed(3)),
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      peaks,
      colorTag: '#0EA5E9',
      url: URL.createObjectURL(blob),
      blob,
      kind: 'audio',
    };
  }

  stopAllScheduled() {
    for (const { src, gain } of this.activeSources.values()) {
      try {
        gain.gain.cancelScheduledValues(0);
        gain.gain.value = 0;
        src.stop();
        src.disconnect();
        gain.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    this.isPlaying = false;
  }

  /**
   * Schedule all active & upcoming audio clips relative to timelineTime.
   * Uses real Web Audio GainNode linearRampToValueAtTime envelopes for Fade In/Out.
   */
  schedulePlayback(project, timelineTime) {
    if (!this.ensureReady()) return;
    this.stopAllScheduled();
    this.isPlaying = true;
    const now = this.ctx.currentTime;
    const audioTracks = project.tracks.filter((t) => t.kind === 'audio');
    const anySolo = audioTracks.some((t) => t.solo);

    for (const audioTrack of audioTracks) {
      if (audioTrack.muted || (anySolo && !audioTrack.solo)) continue;
      for (const clip of audioTrack.clips) {
        if (clip.muted) continue;
        const buf = this.buffers.get(clip.assetId);
        if (!buf) continue;
        const clipEnd = clip.startTime + clip.duration;
        if (clipEnd <= timelineTime + 0.01) continue;

        const delaySec = Math.max(0, clip.startTime - timelineTime);
        const passedSec = Math.max(0, timelineTime - clip.startTime);
        const speed = Math.max(0.25, Math.min(4.0, Number(clip.speed || 1)));
        const srcOffset = Math.max(0, (clip.sourceIn || 0) + passedSec * speed);
        const remainTimelineDur = Math.max(0.02, clip.duration - passedSec);
        const remainSrcDur = Math.min(buf.duration - srcOffset, remainTimelineDur * speed);
        if (remainSrcDur <= 0.02) continue;

        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = speed;

        const gain = this.ctx.createGain();
        const targetVol = Math.max(0, Math.min(2.0, Number(clip.volume ?? 1.0)));
        const fadeIn = Math.max(0, Math.min(clip.duration * 0.45, Number(clip.fadeIn || 0)));
        const fadeOut = Math.max(0, Math.min(clip.duration * 0.45, Number(clip.fadeOut || 0)));
        const tStart = now + delaySec;
        const tEnd = tStart + remainTimelineDur;

        gain.gain.setValueAtTime(0, tStart);
        if (passedSec < fadeIn && fadeIn > 0.01) {
          const startRatio = passedSec / fadeIn;
          gain.gain.setValueAtTime(targetVol * startRatio, tStart);
          gain.gain.linearRampToValueAtTime(targetVol, tStart + (fadeIn - passedSec));
        } else {
          gain.gain.setValueAtTime(targetVol, tStart);
        }

        if (fadeOut > 0.01) {
          const fadeOutStart = Math.max(tStart, tEnd - fadeOut);
          gain.gain.setValueAtTime(targetVol, fadeOutStart);
          gain.gain.linearRampToValueAtTime(0.0001, tEnd);
        } else {
          gain.gain.setValueAtTime(targetVol, Math.max(tStart, tEnd - 0.01));
        }

        src.connect(gain);
        gain.connect(this.masterGain);
        src.start(tStart, srcOffset, remainSrcDur);
        this.activeSources.set(clip.id, { src, gain });
        src.onended = () => {
          if (this.activeSources.get(clip.id)?.src === src) {
            this.activeSources.delete(clip.id);
          }
        };
      }
    }
  }

  /**
   * Call FFmpeg backend `/api/video/extract-audio` to detach a video clip's audio stream onto A1.
   */
  async extractAudioFromVideoAsset(asset) {
    this.ensureReady();
    if (!asset) throw new Error('No clip asset selected.');
    let res;
    if (asset.sampleUrl && !asset.sampleUrl.startsWith('blob:')) {
      res = await fetch('../api/video/extract-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sample_url: asset.sampleUrl }),
      });
    } else if (asset.file) {
      res = await fetch('../api/video/extract-audio', {
        method: 'POST',
        headers: { 'Content-Type': asset.file.type || 'video/mp4' },
        body: asset.file,
      });
    } else if (asset.url) {
      const blob = await (await fetch(asset.url)).blob();
      res = await fetch('../api/video/extract-audio', {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'video/mp4' },
        body: blob,
      });
    } else {
      throw new Error('Asset cannot be read for audio extraction.');
    }

    const ct = (res.headers.get('Content-Type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      const data = await res.json();
      if (data.has_audio === false) return { hasAudio: false, message: data.message || 'No audio track in clip.' };
      throw new Error(data.message || 'Audio extraction failed.');
    }
    if (!res.ok) throw new Error(`Extract failed (${res.status})`);
    const wavBlob = await res.blob();
    const arr = await wavBlob.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arr.slice(0));
    const assetId = `ext_${Date.now().toString(36)}`;
    const peaks = computePeaks(audioBuffer, 140);
    this.buffers.set(assetId, audioBuffer);
    this.peaks.set(assetId, peaks);
    return {
      hasAudio: true,
      asset: {
        id: assetId,
        name: `${asset.name} (Audio)`,
        duration: Number(audioBuffer.duration.toFixed(3)),
        peaks,
        url: URL.createObjectURL(wavBlob),
        colorTag: '#10b981',
        kind: 'audio',
      },
    };
  }

  getExportAudioTracks() {
    if (!this.initialized || !this.exportDest) return [];
    return this.exportDest.stream.getAudioTracks();
  }
}
