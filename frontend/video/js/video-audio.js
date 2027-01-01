/**
 * CineGrade — Real-Time Web Audio Voice Cleanup, EQ, Compressor & Studio Space Engine
 */

function createStudioImpulse(ctx, seconds = 1.15, decay = 2.6) {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env * 0.45;
    }
  }
  return buf;
}

export class VideoAudioEngine {
  /**
   * @param {HTMLVideoElement} videoEl
   */
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.ctx = null;
    this.source = null;
    this.hpf = null;
    this.mudCut = null;
    this.presence = null;
    this.compressor = null;
    this.convolver = null;
    this.dryGain = null;
    this.wetGain = null;
    this.masterGain = null;
    this.exportDest = null;
    this.initialized = false;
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
      const source = ctx.createMediaElementSource(this.videoEl);

      const hpf = ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 85;
      hpf.Q.value = 0.7;

      const mudCut = ctx.createBiquadFilter();
      mudCut.type = 'peaking';
      mudCut.frequency.value = 310;
      mudCut.Q.value = 1.2;
      mudCut.gain.value = -2.5;

      const presence = ctx.createBiquadFilter();
      presence.type = 'highshelf';
      presence.frequency.value = 3200;
      presence.gain.value = 2.0;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 14;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.008;
      comp.release.value = 0.14;

      const convolver = ctx.createConvolver();
      convolver.buffer = createStudioImpulse(ctx);

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1.0;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.0;

      const masterGain = ctx.createGain();
      masterGain.gain.value = 1.0;

      const exportDest = ctx.createMediaStreamDestination();

      source.connect(hpf);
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
      this.source = source;
      this.hpf = hpf;
      this.mudCut = mudCut;
      this.presence = presence;
      this.compressor = comp;
      this.convolver = convolver;
      this.dryGain = dryGain;
      this.wetGain = wetGain;
      this.masterGain = masterGain;
      this.exportDest = exportDest;
      this.initialized = true;
      return true;
    } catch {
      return false;
    }
  }

  applyParams({ voiceClean = 0.6, voiceBoost = 0.45, studioAudio = false } = {}) {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.hpf.frequency.setTargetAtTime(45 + voiceClean * 75, t, 0.04);
    this.mudCut.gain.setTargetAtTime(-voiceClean * 5.0, t, 0.04);
    this.compressor.threshold.setTargetAtTime(-8 - voiceClean * 18, t, 0.04);
    this.presence.gain.setTargetAtTime(voiceBoost * 6.5, t, 0.04);
    this.wetGain.gain.setTargetAtTime(studioAudio ? 0.16 : 0.0, t, 0.06);
  }

  getExportAudioTracks() {
    if (!this.initialized || !this.exportDest) return [];
    return this.exportDest.stream.getAudioTracks();
  }
}
