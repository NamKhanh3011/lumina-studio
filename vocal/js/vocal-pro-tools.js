/**
 * VelvetMic — Audio & Voice Studio Pro Companion Tools (Phase 3)
 * Real Microphone Selector + Live VU Meter + Clipping LED + 3-2-1 Countdown + Pause/Resume + Overdub,
 * Auto Silence Removal, Independent Pitch/Speed, 3-Band EQ, Gain 0-300%, Auto-Ducking BGM,
 * AI Text-to-Speech (edge-tts / OpenAI), WAV/MP3 Mixdown & Direct Send to Shared Media Asset Store -> AI Video!
 */

import { saveAssetToStore, sendToAiVideo } from '../../shared/asset-store.js?v=1';

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Blob encode failed'));
    fr.readAsDataURL(blob);
  });
}

function initVocalProTools() {
  const dock = document.getElementById('vocal-pro-dock');
  const toggleBtn = document.getElementById('btn-toggle-vocal-pro');
  const statusEl = document.getElementById('vp-status');
  const vuFill = document.getElementById('vp-vu-fill');
  const clipLed = document.getElementById('vp-clip-led');
  const recTimer = document.getElementById('vp-rec-timer');
  const previewAudio = document.getElementById('vp-preview-audio');
  if (!dock) return;

  let mediaStream = null;
  let recorder = null;
  let recChunks = [];
  let vuCtx = null;
  let vuAnalyser = null;
  let vuRaf = 0;
  let recStartMs = 0;
  let activeVoiceBlob = null;
  let activeBgmBlob = null;
  let keepSegments = null;

  function setStatus(msg, isErr = false) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.color = isErr ? '#fca5a5' : '#ff8fb7';
  }

  toggleBtn?.addEventListener('click', () => {
    dock.classList.toggle('open');
    toggleBtn.classList.toggle('active', dock.classList.contains('open'));
    if (dock.classList.contains('open')) populateMicrophones();
  });
  document.getElementById('btn-close-vocal-pro')?.addEventListener('click', () => {
    dock.classList.remove('open');
    toggleBtn?.classList.remove('active');
  });

  async function populateMicrophones() {
    const sel = document.getElementById('vp-mic-select');
    if (!sel || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const mics = devs.filter((d) => d.kind === 'audioinput');
      sel.innerHTML = mics.length
        ? mics.map((m, i) => `<option value="${m.deviceId}">${m.label || `Microphone ${i + 1}`}</option>`).join('')
        : '<option value="">Default Microphone</option>';
    } catch {
      sel.innerHTML = '<option value="">Default Microphone</option>';
    }
  }

  function startVuLoop() {
    if (!vuAnalyser) return;
    const arr = new Uint8Array(vuAnalyser.frequencyBinCount);
    const tick = () => {
      if (!vuAnalyser) return;
      vuAnalyser.getByteTimeDomainData(arr);
      let peak = 0;
      for (let i = 0; i < arr.length; i++) {
        const v = Math.abs(arr[i] - 128) / 128;
        if (v > peak) peak = v;
      }
      if (vuFill) vuFill.style.width = `${Math.min(100, Math.round(peak * 130))}%`;
      if (clipLed) clipLed.classList.toggle('clip', peak > 0.92);
      if (recorder && recorder.state === 'recording' && recTimer) {
        recTimer.textContent = `${((Date.now() - recStartMs) / 1000).toFixed(1)}s REC`;
      }
      vuRaf = requestAnimationFrame(tick);
    };
    vuRaf = requestAnimationFrame(tick);
  }

  function stopVuLoop() {
    cancelAnimationFrame(vuRaf);
    vuAnalyser = null;
    if (vuFill) vuFill.style.width = '0%';
    if (clipLed) clipLed.classList.remove('clip');
    if (vuCtx) {
      vuCtx.close().catch(() => {});
      vuCtx = null;
    }
  }

  document.getElementById('btn-vp-rec')?.addEventListener('click', async () => {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
      return;
    }
    try {
      const useCountdown = document.getElementById('chk-vp-countdown')?.checked;
      if (useCountdown) {
        for (const n of [3, 2, 1]) {
          setStatus(`Recording starts in ${n}…`);
          await new Promise((r) => setTimeout(r, 650));
        }
      }
      const devId = document.getElementById('vp-mic-select')?.value;
      const constraints = { audio: devId ? { deviceId: { exact: devId } } : true };
      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      vuCtx = new AudioCtx();
      const src = vuCtx.createMediaStreamSource(mediaStream);
      vuAnalyser = vuCtx.createAnalyser();
      vuAnalyser.fftSize = 512;
      src.connect(vuAnalyser);
      startVuLoop();

      // Optional Overdub backing track playback
      const overdubEl = document.getElementById('vp-bgm-preview');
      if (document.getElementById('chk-vp-overdub')?.checked && activeBgmBlob && overdubEl) {
        overdubEl.src = URL.createObjectURL(activeBgmBlob);
        overdubEl.currentTime = 0;
        overdubEl.play().catch(() => {});
      }

      recChunks = [];
      recorder = new MediaRecorder(mediaStream);
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      recorder.onstop = () => {
        activeVoiceBlob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
        keepSegments = null;
        if (previewAudio) {
          previewAudio.src = URL.createObjectURL(activeVoiceBlob);
          previewAudio.classList.remove('hidden');
        }
        overdubEl?.pause();
        mediaStream?.getTracks().forEach((t) => t.stop());
        stopVuLoop();
        document.getElementById('btn-vp-rec').textContent = '● Record';
        document.getElementById('btn-vp-pause').disabled = true;
        setStatus(`Captured ${(activeVoiceBlob.size / 1024).toFixed(0)} KB live recording!`);
      };
      recStartMs = Date.now();
      recorder.start(150);
      document.getElementById('btn-vp-rec').textContent = '■ Stop';
      document.getElementById('btn-vp-pause').disabled = false;
      setStatus('Recording live microphone…');
    } catch (err) {
      setStatus(`Mic error: ${err.message}`, true);
    }
  });

  document.getElementById('btn-vp-pause')?.addEventListener('click', (e) => {
    if (!recorder) return;
    if (recorder.state === 'recording') {
      recorder.pause();
      e.currentTarget.textContent = 'Resume';
      setStatus('Recording paused');
    } else if (recorder.state === 'paused') {
      recorder.resume();
      e.currentTarget.textContent = 'Pause';
      setStatus('Recording resumed');
    }
  });

  document.getElementById('vp-voice-file')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    activeVoiceBlob = f;
    keepSegments = null;
    if (previewAudio) {
      previewAudio.src = URL.createObjectURL(f);
      previewAudio.classList.remove('hidden');
    }
    setStatus(`Loaded voice: ${f.name}`);
  });

  document.getElementById('vp-bgm-file')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    activeBgmBlob = f;
    setStatus(`Loaded BGM track for Overdub/Ducking: ${f.name}`);
  });

  // Voice Changer Presets
  document.getElementById('vp-voice-preset')?.addEventListener('change', (e) => {
    const p = e.target.value;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    if (p === 'deep') { set('vp-pitch', -4); set('vp-bass', 4); set('vp-treble', -1); }
    else if (p === 'anime') { set('vp-pitch', 5); set('vp-bass', -2); set('vp-treble', 4); }
    else if (p === 'podcast') { set('vp-pitch', -1); set('vp-bass', 3); set('vp-mid', 1); set('vp-treble', 3); }
    else { set('vp-pitch', 0); set('vp-bass', 0); set('vp-mid', 0); set('vp-treble', 0); }
    setStatus(`Voice preset: ${p}`);
  });

  // Auto Silence Detection
  document.getElementById('btn-vp-silence')?.addEventListener('click', async () => {
    if (!activeVoiceBlob) { setStatus('Record or pick a voice file first.', true); return; }
    setStatus('Detecting silent pauses…');
    try {
      const audioB64 = await blobToDataUrl(activeVoiceBlob);
      const thr = Number(document.getElementById('vp-sil-db')?.value || -35);
      const minMs = Number(document.getElementById('vp-sil-ms')?.value || 450);
      const res = await fetch('../api/audio/silence-detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audio_b64: audioB64, threshold_db: thr, min_silence_ms: minMs }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || 'Silence detect failed');
      keepSegments = d.keep_segments || null;
      setStatus(`Found ${d.silences.length} pause(s) — cuts ${d.removed_sec}s (${d.original_duration}s → ${d.trimmed_duration}s)!`);
    } catch (err) {
      setStatus(`Silence error: ${err.message}`, true);
    }
  });

  // AI Text-to-Speech
  document.getElementById('btn-vp-tts')?.addEventListener('click', async () => {
    const text = (document.getElementById('vp-tts-text')?.value || '').trim();
    const voice = document.getElementById('vp-tts-voice')?.value || 'vi-VN-HoaiMyNeural';
    if (!text) { setStatus('Enter script text for AI TTS first.', true); return; }
    setStatus('Synthesizing AI voice (edge-tts / OpenAI)…');
    try {
      const res = await fetch('../api/audio/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, save_to_store: false }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || `HTTP ${res.status}`);
      }
      activeVoiceBlob = await res.blob();
      keepSegments = null;
      if (previewAudio) {
        previewAudio.src = URL.createObjectURL(activeVoiceBlob);
        previewAudio.classList.remove('hidden');
      }
      setStatus(`Generated AI TTS (${(activeVoiceBlob.size / 1024).toFixed(0)} KB MP3)!`);
    } catch (err) {
      setStatus(`TTS error: ${err.message}`, true);
    }
  });

  async function processAndExport({ saveOnly = false, sendAi = false } = {}) {
    if (!activeVoiceBlob) {
      setStatus('Record mic, upload voice, or generate TTS first.', true);
      return;
    }
    setStatus('Processing DSP chain + Auto-Ducking mixdown…');
    try {
      const fmt = document.getElementById('vp-export-fmt')?.value || 'mp3';
      const payload = {
        audio_b64: await blobToDataUrl(activeVoiceBlob),
        bgm_b64: activeBgmBlob ? await blobToDataUrl(activeBgmBlob) : '',
        denoise: Number(document.getElementById('vp-denoise')?.value || 0.65),
        gain: Number(document.getElementById('vp-gain')?.value || 1.0),
        speed: Number(document.getElementById('vp-speed')?.value || 1.0),
        pitch_semitones: Number(document.getElementById('vp-pitch')?.value || 0),
        bass_db: Number(document.getElementById('vp-bass')?.value || 0),
        mid_db: Number(document.getElementById('vp-mid')?.value || 0),
        treble_db: Number(document.getElementById('vp-treble')?.value || 0),
        reverb: Number(document.getElementById('vp-reverb')?.value || 0.12),
        fade_in: Number(document.getElementById('vp-fadein')?.value || 0.15),
        fade_out: Number(document.getElementById('vp-fadeout')?.value || 0.25),
        auto_duck: Boolean(document.getElementById('chk-vp-duck')?.checked),
        bgm_volume: 0.35,
        keep_segments: keepSegments,
        format: fmt,
      };
      const res = await fetch('../api/audio/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`Process HTTP ${res.status}`);
      const outBlob = await res.blob();
      const dur = Number(res.headers.get('X-Audio-Duration') || '0');
      if (previewAudio) {
        previewAudio.src = URL.createObjectURL(outBlob);
        previewAudio.classList.remove('hidden');
      }

      if (saveOnly || sendAi) {
        const saved = await saveAssetToStore({
          blob: outBlob,
          name: `voice-pro-${Date.now().toString(36)}.${fmt}`,
          kind: 'audio',
          sourceModule: 'vocal',
          metadata: { duration_sec: dur, format: fmt },
        });
        setStatus(`Saved ${fmt.toUpperCase()} (${dur.toFixed(1)}s) to Asset Library!`);
        if (sendAi) sendToAiVideo({ audioId: saved.id, mode: 'talking' });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(outBlob);
        a.download = `lumina-voice-pro.${fmt}`;
        a.click();
        setStatus(`Downloaded mixdown .${fmt} (${dur.toFixed(1)}s)!`);
      }
    } catch (err) {
      setStatus(`Mixdown error: ${err.message}`, true);
    }
  }

  document.getElementById('btn-vp-download')?.addEventListener('click', () => processAndExport({ saveOnly: false, sendAi: false }));
  document.getElementById('btn-vp-save-asset')?.addEventListener('click', () => processAndExport({ saveOnly: true, sendAi: false }));
  document.getElementById('btn-vp-send-ai')?.addEventListener('click', () => processAndExport({ saveOnly: true, sendAi: true }));
}

window.addEventListener('DOMContentLoaded', initVocalProTools);
