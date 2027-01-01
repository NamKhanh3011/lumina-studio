/**
 * CineGrade — Trimmed WebGL2 + Web Audio MediaRecorder Exporter + Frame Snapshot
 * Supports exact Megapixel / custom WxH, Social Templates, Frames & MP4/VP9/VP8.
 */

import { VideoShaderEngine } from './video-shader.js';
import { computeExactDimensions, drawSocialFrameOnCanvas } from '../../shared/presets.js?v=1';

function pickSupportedMime(preferred = 'auto') {
  const byPref = {
    mp4: ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'],
    webm_vp9: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8,opus', 'video/webm'],
    webm_vp8: ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm'],
    auto: ['video/mp4;codecs=avc1,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
  };
  const candidates = byPref[preferred] || byPref.auto;
  for (const m of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) {
      return m;
    }
  }
  return '';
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

export async function exportGradedFrameSnapshot({
  source,
  params,
  srcW = 640,
  srcH = 360,
  targetMp = 0,
  customW = 0,
  customH = 0,
  frameStyle = 'none',
  format = 'png',
  quality = 95,
  isVip = false,
}) {
  const dims = computeExactDimensions({
    srcW,
    srcH,
    templateId: params.aspect || 'original',
    targetMp: isVip ? targetMp : Math.min(3.7, targetMp),
    customW,
    customH,
    defaultLongEdge: isVip ? 3840 : 1920,
    maxLongEdge: isVip ? 4096 : 2560,
  });

  const offCanvas = document.createElement('canvas');
  offCanvas.width = dims.width;
  offCanvas.height = dims.height;
  const offEngine = new VideoShaderEngine(offCanvas, { preserveDrawingBuffer: true, forceAfterMode: true });
  try {
    offEngine.render(source, params, srcW, srcH);
    const outCanvas = drawSocialFrameOnCanvas(offCanvas, frameStyle, 'CineGrade');
    const mime = format === 'jpg' ? 'image/jpeg' : (format === 'webp' ? 'image/webp' : 'image/png');
    const ext = format === 'jpg' ? 'jpg' : (format === 'webp' ? 'webp' : 'png');
    const blob = await new Promise((resolve) => outCanvas.toBlob((b) => resolve(b), mime, Math.max(0.7, Math.min(1, quality / 100))));
    if (!blob) throw new Error('Snapshot encode failed');
    const filename = `lumina-video-frame-${dims.width}x${dims.height}.${ext}`;
    triggerDownload(blob, filename);
    return { filename, width: outCanvas.width, height: outCanvas.height };
  } finally {
    offEngine.dispose();
  }
}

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
    targetMp = 0,
    customW = 0,
    customH = 0,
    videoFormat = 'auto',
    fps = 0,
    bitrateMbps = 0,
    frameStyle = 'none',
    signal,
    onProgress,
  } = opts;

  if (!window.MediaRecorder) {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const srcW = useFallbackCanvas ? (fallbackCanvas?.width || 640) : (videoEl.videoWidth || 640);
  const srcH = useFallbackCanvas ? (fallbackCanvas?.height || 360) : (videoEl.videoHeight || 360);
  const dims = computeExactDimensions({
    srcW,
    srcH,
    templateId: params.aspect || 'original',
    targetMp: isVip ? targetMp : Math.min(3.7, targetMp),
    customW,
    customH,
    defaultLongEdge: isVip ? 3840 : 1280,
    maxLongEdge: isVip ? 3840 : 1920,
  });

  const width = dims.width;
  const height = dims.height;
  const outFps = fps > 0 ? Math.min(isVip ? 60 : 30, fps) : (isVip ? 60 : 30);
  const videoBitsPerSecond = (bitrateMbps > 0 ? bitrateMbps : (isVip ? 12 : 4.5)) * 1_000_000;

  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const offEngine = new VideoShaderEngine(offCanvas, { preserveDrawingBuffer: true, forceAfterMode: true });

  const useFramed = frameStyle && frameStyle !== 'none';
  const recCanvas = useFramed ? drawSocialFrameOnCanvas(offCanvas, frameStyle, 'CineGrade') : offCanvas;
  const recCtx = useFramed ? recCanvas.getContext('2d') : null;

  const mimeType = pickSupportedMime(videoFormat);
  const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
  const tierLabel = isVip ? 'vip-master' : 'clean-hd';
  const filename = `lumina-cinema-${tierLabel}-${width}x${height}.${ext}`;

  const stream = recCanvas.captureStream(outFps);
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
    lut: isVip ? params.lut : 'none',
    halation: isVip ? params.halation : 0,
    spotlight: isVip ? params.spotlight : 0,
    grain: isVip ? params.grain : 0,
    aspect: isVip ? params.aspect : ((params.aspect === '2.39:1' || params.aspect === 'cinema_239') ? 'original' : params.aspect),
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
        resolve({ filename, size: blob.size, width: recCanvas.width, height: recCanvas.height, mimeType: mimeType || 'video/webm' });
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
    if (onProgress) onProgress(0.02, `0% • ${recCanvas.width}×${recCanvas.height} @ ${outFps}fps`);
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
      if (useFramed && recCtx) {
        const framed = drawSocialFrameOnCanvas(offCanvas, frameStyle, 'CineGrade');
        recCtx.drawImage(framed, 0, 0, recCanvas.width, recCanvas.height);
      }

      let progress;
      if (useFallbackCanvas) {
        const elapsed = ((performance.now() - startWall) / 1000) * speed;
        progress = Math.min(1, elapsed / duration);
      } else {
        progress = Math.min(1, Math.max(0, (videoEl.currentTime - trimStart) / duration));
      }

      if (onProgress) {
        onProgress(progress, `${Math.round(progress * 100)}% • ${recCanvas.width}×${recCanvas.height} @ ${outFps}fps`);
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
    return await finishPromise;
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
