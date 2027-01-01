/**
 * CineGrade — Trimmed WebGL2 + Web Audio MediaRecorder Exporter
 * Zero server cost, zero watermarks, works on both Workers & static GitHub Pages.
 */

import { VideoShaderEngine } from './video-shader.js';

function pickSupportedMime() {
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const m of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return '';
}

function makeEven(n) {
  const v = Math.max(2, Math.round(n));
  return v % 2 === 0 ? v : v - 1;
}

function computeOutputSize(srcW, srcH, aspect, isVip) {
  const maxLong = isVip ? 3840 : 1280;
  let w = srcW || 640;
  let h = srcH || 360;

  if (aspect === '9:16') {
    h = Math.min(maxLong, Math.max(h, 1080));
    w = h * (9 / 16);
  } else if (aspect === '16:9') {
    w = Math.min(maxLong, Math.max(w, 1280));
    h = w * (9 / 16);
  } else {
    const scale = Math.min(maxLong / Math.max(w, h), isVip ? 2.0 : 1.5);
    if (isVip || Math.max(w, h) > maxLong) {
      w *= scale;
      h *= scale;
    }
  }
  return { width: makeEven(w), height: makeEven(h) };
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * @param {object} opts
 * @param {HTMLVideoElement} opts.videoEl
 * @param {HTMLCanvasElement} [opts.fallbackCanvas]
 * @param {boolean} opts.useFallbackCanvas
 * @param {import('./video-audio.js').VideoAudioEngine} opts.audioEngine
 * @param {object} opts.params
 * @param {number} opts.trimStart
 * @param {number} opts.trimEnd
 * @param {number} opts.speed
 * @param {boolean} opts.isVip
 * @param {AbortSignal} [opts.signal]
 * @param {(progress: number, statusText: string) => void} [opts.onProgress]
 */
export async function exportGradedVideo(opts) {
  const {
    videoEl,
    fallbackCanvas,
    useFallbackCanvas,
    audioEngine,
    params,
    trimStart,
    trimEnd,
    speed,
    isVip,
    signal,
    onProgress,
  } = opts;

  if (!window.MediaRecorder) {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const srcW = useFallbackCanvas ? (fallbackCanvas?.width || 640) : (videoEl.videoWidth || 640);
  const srcH = useFallbackCanvas ? (fallbackCanvas?.height || 360) : (videoEl.videoHeight || 360);
  const { width, height } = computeOutputSize(srcW, srcH, params.aspect || 'original', isVip);
  const fps = isVip ? 60 : 30;
  const videoBitsPerSecond = isVip ? 12_000_000 : 4_500_000;

  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const offEngine = new VideoShaderEngine(offCanvas, { preserveDrawingBuffer: true, forceAfterMode: true });

  const mimeType = pickSupportedMime();
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
  const tierLabel = isVip ? 'vip-4k' : 'clean-hd';
  const filename = `lumina-cinema-${tierLabel}.${ext}`;

  const stream = offCanvas.captureStream(fps);
  if (!useFallbackCanvas && !videoEl.muted) {
    try {
      audioEngine.ensureReady();
      for (const track of audioEngine.getExportAudioTracks()) {
        stream.addTrack(track);
      }
    } catch {
      // proceed video-only if audio track cannot be attached
    }
  }

  const recorderOpts = { videoBitsPerSecond };
  if (mimeType) recorderOpts.mimeType = mimeType;
  const recorder = new MediaRecorder(stream, recorderOpts);
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const prevPaused = videoEl.paused;
  const prevLoop = videoEl.loop;
  const prevRate = videoEl.playbackRate;
  const prevTime = videoEl.currentTime;

  const duration = Math.max(0.25, trimEnd - trimStart);
  const exportParams = {
    ...params,
    // Free tier strips VIP LUT/Halation/Spotlight/Grain/2.39:1 cleanly
    lut: isVip ? params.lut : 'none',
    halation: isVip ? params.halation : 0,
    spotlight: isVip ? params.spotlight : 0,
    grain: isVip ? params.grain : 0,
    aspect: isVip ? params.aspect : (params.aspect === '2.39:1' ? 'original' : params.aspect),
  };

  let rafId = 0;
  let stopped = false;

  const finishPromise = new Promise((resolve, reject) => {
    recorder.onerror = (ev) => reject(ev?.error || new Error('Recording failed'));
    recorder.onstop = () => {
      try {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        if (!signal?.aborted && blob.size > 0) {
          triggerDownload(blob, filename);
        }
        resolve({ filename, size: blob.size, width, height, mimeType: mimeType || 'video/webm' });
      } catch (err) {
        reject(err);
      }
    };
  });

  const stopRecording = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    if (!useFallbackCanvas) {
      videoEl.pause();
    }
  };

  if (signal) {
    signal.addEventListener('abort', stopRecording, { once: true });
  }

  try {
    if (onProgress) onProgress(0.02, `0% • ${width}×${height} @ ${fps}fps`);
    if (!useFallbackCanvas) {
      videoEl.loop = false;
      videoEl.playbackRate = speed;
      videoEl.currentTime = trimStart;
      await new Promise((res) => {
        const onSeek = () => res();
        videoEl.addEventListener('seeked', onSeek, { once: true });
        setTimeout(res, 250);
      });
    }

    const startWall = performance.now();
    recorder.start(150);

    if (!useFallbackCanvas) {
      await videoEl.play().catch(() => {});
    }

    const pump = () => {
      if (stopped) return;
      if (signal?.aborted) {
        stopRecording();
        return;
      }

      const source = useFallbackCanvas ? fallbackCanvas : videoEl;
      offEngine.render(source, exportParams, srcW, srcH);

      let progress;
      if (useFallbackCanvas) {
        const elapsed = ((performance.now() - startWall) / 1000) * speed;
        progress = Math.min(1, elapsed / duration);
      } else {
        progress = Math.min(1, Math.max(0, (videoEl.currentTime - trimStart) / duration));
      }

      if (onProgress) {
        onProgress(progress, `${Math.round(progress * 100)}% • ${width}×${height} @ ${fps}fps`);
      }

      const done = useFallbackCanvas
        ? progress >= 1
        : (videoEl.ended || videoEl.currentTime >= trimEnd - 0.02);

      if (done) {
        stopRecording();
        return;
      }
      rafId = requestAnimationFrame(pump);
    };

    rafId = requestAnimationFrame(pump);
    const result = await finishPromise;
    return result;
  } finally {
    cancelAnimationFrame(rafId);
    offEngine.dispose();
    if (!useFallbackCanvas) {
      videoEl.loop = prevLoop;
      videoEl.playbackRate = prevRate;
      videoEl.currentTime = prevTime;
      if (prevPaused) videoEl.pause();
      else videoEl.play().catch(() => {});
    }
  }
}
