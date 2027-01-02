/**
 * VelvetMic — Audio & Voice Studio Pro Companion Tools (Phase 3 / QA Flagship Upgrade)
 * Real Microphone Selector + Live VU Meter + Clipping LED + 3-2-1 Countdown + Pause/Resume + Overdub,
 * Interactive Waveform Canvas (Zoom, Drag-Trim Selection, Undo, Live Mic Scope & Red Silence Overlay),
 * One-click Preloaded Demo Session (Voice w/ Pauses + Lo-Fi Beat), Graceful Mic Denial UX,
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
  const waveCanvas = document.getElementById('vp-wave-canvas');
  const undoBtn = document.getElementById('btn-vp-undo');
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
  let detectedSilences = [];
  let voiceDuration = 0;
  let wavePeaks = [];
  let waveZoom = 1.0;
  let selRange = null; // [startFrac, endFrac]
  let isDraggingWave = false;
  let dragStartFrac = 0;
  const undoStack = [];

  function setStatus(msg, isErr = false) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.style.color = isErr ? '#fca5a5' : '#ff8fb7';
  }

  function pushUndoSnapshot() {
    if (!activeVoiceBlob) return;
    undoStack.push({
      blob: activeVoiceBlob,
      keepSegments: keepSegments ? JSON.parse(JSON.stringify(keepSegments)) : null,
      detectedSilences: JSON.parse(JSON.stringify(detectedSilences)),
      peaks: wavePeaks.slice(),
      dur: voiceDuration,
    });
    if (undoStack.length > 10) undoStack.shift();
    if (undoBtn) undoBtn.disabled = !undoStack.length;
  }

  function drawWaveform() {
    if (!waveCanvas) return;
    const ctx = waveCanvas.getContext('2d');
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    ctx.fillStyle = '#07070a';
    ctx.fillRect(0, 0, w, h);

    // Center line
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, h / 2, w, 1);

    if (!wavePeaks.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Click "Load Demo Session" or Record Mic', w / 2, h / 2 + 4);
      return;
    }

    const totalBars = wavePeaks.length;
    const visibleBars = Math.max(20, Math.floor(totalBars / waveZoom));
    const barW = w / visibleBars;

    // Detected silence overlays (shaded crimson)
    if (detectedSilences.length && voiceDuration > 0) {
      const visibleDur = voiceDuration / waveZoom;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      for (const s of detectedSilences) {
        const x0 = (Number(s.start) / visibleDur) * w;
        const x1 = (Number(s.end) / visibleDur) * w;
        if (x0 < w && x1 > 0) ctx.fillRect(Math.max(0, x0), 0, Math.max(2, Math.min(w, x1) - Math.max(0, x0)), h);
      }
    }

    // Drag selection overlay
    if (selRange) {
      const [a, b] = selRange[0] <= selRange[1] ? selRange : [selRange[1], selRange[0]];
      ctx.fillStyle = 'rgba(79, 124, 255, 0.25)';
      ctx.fillRect(a * w, 0, (b - a) * w, h);
    }

    for (let i = 0; i < visibleBars; i++) {
      const amp = Math.max(0.04, wavePeaks[i] || 0);
      const bh = amp * (h - 10);
      ctx.fillStyle = '#ff6b9d';
      ctx.fillRect(i * barW, (h - bh) / 2, Math.max(1.2, barW - 0.8), bh);
    }
  }

  async function decodePeaksFromBlob(blob) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const tmp = new AudioCtx();
      const buf = await tmp.decodeAudioData((await blob.arrayBuffer()).slice(0));
      voiceDuration = buf.duration;
      const ch = buf.getChannelData(0);
      const bars = 180;
      const step = Math.max(1, Math.floor(ch.length / bars));
      const pks = [];
      let mx = 0.001;
      for (let i = 0; i < bars; i++) {
        let pk = 0;
        const s0 = i * step;
        const s1 = Math.min(ch.length, s0 + step);
        for (let j = s0; j < s1; j += 2) {
          const v = Math.abs(ch[j]);
          if (v > pk) pk = v;
        }
        pks.push(pk);
        if (pk > mx) mx = pk;
      }
      wavePeaks = pks.map((v) => v / mx);
      tmp.close().catch(() => {});
    } catch {
      wavePeaks = [];
    }
    drawWaveform();
  }

  async function loadDemoSession() {
    setStatus('Loading Pro Demo Session (Voice w/ Pauses + Lo-Fi Beat)…');
    try {
      // Ensure backend demo wavs exist
      await fetch('../api/demo/showcase').catch(() => {});
      let vRes = await fetch('./samples/demo_voice_with_pauses.wav').catch(() => null);
      if (!vRes || !vRes.ok) vRes = await fetch('./samples/voiceover_podcast.wav');
      if (!vRes.ok) throw new Error('Demo voice unavailable');
      const vBlob = await vRes.blob();

      const bRes = await fetch('./samples/demo_lofi_beat.wav').catch(() => null);
      const bBlob = bRes && bRes.ok ? await bRes.blob() : null;

      activeVoiceBlob = vBlob;
      activeBgmBlob = bBlob;
      keepSegments = null;
      detectedSilences = [];
      selRange = null;
      waveZoom = 1.0;
      if (previewAudio) {
        previewAudio.src = URL.createObjectURL(vBlob);
        previewAudio.classList.remove('hidden');
      }
      await decodePeaksFromBlob(vBlob);
      setStatus(`Demo ready (${voiceDuration.toFixed(1)}s voice + ${bBlob ? '8.0s Lo-Fi beat' : 'no beat'}) — try "Detect & Cut Silences" or "Auto-Duck"!`);
    } catch (err) {
      setStatus(`Demo load error: ${err.message}`, true);
    }
  }

  toggleBtn?.addEventListener('click', () => {
    dock.classList.toggle('open');
    toggleBtn.classList.toggle('active', dock.classList.contains('open'));
    if (dock.classList.contains('open')) {
      populateMicrophones();
      drawWaveform();
      if (!activeVoiceBlob) loadDemoSession();
    }
  });
  document.getElementById('btn-close-vocal-pro')?.addEventListener('click', () => {
    dock.classList.remove('open');
    toggleBtn?.classList.remove('active');
  });
  document.getElementById('btn-vp-load-demo')?.addEventListener('click', loadDemoSession);

  // Waveform interactive selection & zoom
  if (waveCanvas) {
    waveCanvas.addEventListener('pointerdown', (e) => {
      if (!wavePeaks.length) return;
      const r = waveCanvas.getBoundingClientRect();
      isDraggingWave = true;
      dragStartFrac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      selRange = [dragStartFrac, dragStartFrac];
      drawWaveform();
    });
    waveCanvas.addEventListener('pointermove', (e) => {
      if (!isDraggingWave) return;
      const r = waveCanvas.getBoundingClientRect();
      const cur = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      selRange = [dragStartFrac, cur];
      drawWaveform();
    });
    window.addEventListener('pointerup', () => { isDraggingWave = false; });
  }
  document.getElementById('btn-vp-zoom-in')?.addEventListener('click', () => { waveZoom = Math.min(4.0, waveZoom * 1.4); drawWaveform(); });
  document.getElementById('btn-vp-zoom-out')?.addEventListener('click', () => { waveZoom = Math.max(1.0, waveZoom / 1.4); drawWaveform(); });
  document.getElementById('btn-vp-trim-sel')?.addEventListener('click', () => {
    if (!activeVoiceBlob || !selRange || voiceDuration <= 0) {
      setStatus('Drag across the waveform first to select a keep range.', true);
      return;
    }
    const [a, b] = selRange[0] <= selRange[1] ? selRange : [selRange[1], selRange[0]];
    if (b - a < 0.04) { setStatus('Selection too short — drag wider.', true); return; }
    pushUndoSnapshot();
    const visibleDur = voiceDuration / waveZoom;
    keepSegments = [[Number((a * visibleDur).toFixed(3)), Number((b * visibleDur).toFixed(3))]];
    setStatus(`Trimmed keep range: ${keepSegments[0][0]}s → ${keepSegments[0][1]}s (applies on Download/Save)!`);
  });
  undoBtn?.addEventListener('click', () => {
    const snap = undoStack.pop();
    if (!snap) return;
    activeVoiceBlob = snap.blob;
    keepSegments = snap.keepSegments;
    detectedSilences = snap.detectedSilences;
    wavePeaks = snap.peaks;
    voiceDuration = snap.dur;
    if (previewAudio) previewAudio.src = URL.createObjectURL(activeVoiceBlob);
    undoBtn.disabled = !undoStack.length;
    drawWaveform();
    setStatus('Restored previous waveform state.');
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
      // Live mic oscilloscope on waveform canvas while recording
      if (waveCanvas) {
        const ctx = waveCanvas.getContext('2d');
        const w = waveCanvas.width;
        const h = waveCanvas.height;
        ctx.fillStyle = '#07070a';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#ff3b7f';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < arr.length; i++) {
          const x = (i / (arr.length - 1)) * w;
          const y = (arr[i] / 255) * h;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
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

      const overdubEl = document.getElementById('vp-bgm-preview');
      if (document.getElementById('chk-vp-overdub')?.checked && activeBgmBlob && overdubEl) {
        overdubEl.src = URL.createObjectURL(activeBgmBlob);
        overdubEl.currentTime = 0;
        overdubEl.play().catch(() => {});
      }

      recChunks = [];
      recorder = new MediaRecorder(mediaStream);
      recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
      recorder.onstop = async () => {
        pushUndoSnapshot();
        activeVoiceBlob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
        keepSegments = null;
        detectedSilences = [];
        if (previewAudio) {
          previewAudio.src = URL.createObjectURL(activeVoiceBlob);
          previewAudio.classList.remove('hidden');
        }
        overdubEl?.pause();
        mediaStream?.getTracks().forEach((t) => t.stop());
        stopVuLoop();
        await decodePeaksFromBlob(activeVoiceBlob);
        document.getElementById('btn-vp-rec').textContent = '● Record';
        document.getElementById('btn-vp-pause').disabled = true;
        setStatus(`Captured ${(activeVoiceBlob.size / 1024).toFixed(0)} KB live recording (${voiceDuration.toFixed(1)}s)!`);
      };
      recStartMs = Date.now();
      recorder.start(150);
      document.getElementById('btn-vp-rec').textContent = '■ Stop';
      document.getElementById('btn-vp-pause').disabled = false;
      setStatus('Recording live microphone…');
    } catch (err) {
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      const noMic = err?.name === 'NotFoundError';
      const hint = denied
        ? 'Microphone access denied — allow mic in browser bar, or click "Load Demo Session" / "Generate AI Voice"!'
        : noMic
          ? 'No microphone detected — click "Load Demo Session" or "Generate AI Voice" instead!'
          : `Mic error: ${err.message}`;
      setStatus(hint, true);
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

  document.getElementById('vp-voice-file')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    pushUndoSnapshot();
    activeVoiceBlob = f;
    keepSegments = null;
    detectedSilences = [];
    if (previewAudio) {
      previewAudio.src = URL.createObjectURL(f);
      previewAudio.classList.remove('hidden');
    }
    await decodePeaksFromBlob(f);
    setStatus(`Loaded voice: ${f.name} (${voiceDuration.toFixed(1)}s)`);
  });

  document.getElementById('vp-bgm-file')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    activeBgmBlob = f;
    setStatus(`Loaded BGM track for Overdub/Ducking: ${f.name}`);
  });

  document.getElementById('vp-voice-preset')?.addEventListener('change', (e) => {
    const p = e.target.value;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    if (p === 'deep') { set('vp-pitch', -4); set('vp-bass', 4); set('vp-treble', -1); }
    else if (p === 'anime') { set('vp-pitch', 5); set('vp-bass', -2); set('vp-treble', 4); }
    else if (p === 'podcast') { set('vp-pitch', -1); set('vp-bass', 3); set('vp-mid', 1); set('vp-treble', 3); }
    else { set('vp-pitch', 0); set('vp-bass', 0); set('vp-mid', 0); set('vp-treble', 0); }
    setStatus(`Voice preset: ${p}`);
  });

  document.getElementById('btn-vp-silence')?.addEventListener('click', async () => {
    if (!activeVoiceBlob) { setStatus('Click "Load Demo Session", Record, or pick a voice file first.', true); return; }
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
      pushUndoSnapshot();
      keepSegments = d.keep_segments || null;
      detectedSilences = d.silences || [];
      drawWaveform();
      setStatus(`Found ${detectedSilences.length} pause(s) (red zones) — cuts ${d.removed_sec}s (${d.original_duration}s → ${d.trimmed_duration}s)!`);
    } catch (err) {
      setStatus(`Silence error: ${err.message}`, true);
    }
  });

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
      pushUndoSnapshot();
      activeVoiceBlob = await res.blob();
      keepSegments = null;
      detectedSilences = [];
      if (previewAudio) {
        previewAudio.src = URL.createObjectURL(activeVoiceBlob);
        previewAudio.classList.remove('hidden');
      }
      await decodePeaksFromBlob(activeVoiceBlob);
      setStatus(`Generated AI TTS (${(activeVoiceBlob.size / 1024).toFixed(0)} KB MP3, ${voiceDuration.toFixed(1)}s)!`);
    } catch (err) {
      setStatus(`TTS error: ${err.message}`, true);
    }
  });

  async function processAndExport({ saveOnly = false, sendAi = false } = {}) {
    if (!activeVoiceBlob) {
      setStatus('Click "Load Demo Session", record mic, upload voice, or generate TTS first.', true);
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

  drawWaveform();
}

window.addEventListener('DOMContentLoaded', initVocalProTools);
