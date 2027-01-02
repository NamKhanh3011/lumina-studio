/**
 * Lumina Studio Pro NLE — Full Multi-Track Export Pipeline (720p / 1080p / 4K, 30 / 60fps)
 * Renders every clip, transition, Meitu face/body warp, color grade, auto cutout, text layer,
 * and mixed audio tracks (with real volume & fade envelopes).
 * Supports both instant WebGL2/MediaRecorder AND server-side FFmpeg H.264/AAC `.mp4` transcoding!
 */

import { VideoCompositor } from '../render/compositor.js';
import { computeExactDimensions, drawSocialFrameOnCanvas } from '../../../shared/presets.js?v=1';

function pickSupportedMime(preferred = 'auto') {
  const map = {
    mp4: ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'],
    mp4_studio: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
    webm_vp9: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9', 'video/webm'],
    webm_vp8: ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8', 'video/webm'],
    auto: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/webm'],
  };
  for (const m of (map[preferred] || map.auto)) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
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
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportFrameSnapshot({
  compositorSourceCanvas,
  frameStyle = 'none',
  format = 'png',
  quality = 95,
}) {
  const outCanvas = drawSocialFrameOnCanvas(compositorSourceCanvas, frameStyle, 'Lumina Studio');
  const mime = format === 'jpg' ? 'image/jpeg' : (format === 'webp' ? 'image/webp' : 'image/png');
  const ext = format === 'jpg' ? 'jpg' : (format === 'webp' ? 'webp' : 'png');
  const blob = await new Promise((resolve) => outCanvas.toBlob((b) => resolve(b), mime, Math.max(0.7, Math.min(1, quality / 100))));
  if (!blob) throw new Error('Snapshot encode failed');
  const filename = `lumina-frame-${outCanvas.width}x${outCanvas.height}.${ext}`;
  triggerDownload(blob, filename);
  return { filename, width: outCanvas.width, height: outCanvas.height };
}

export async function exportMultiTrackTimeline({
  store,
  audioMixer,
  getVideoForAsset,
  landmarkTracker,
  isVip,
  vipToken,
  targetRes = '1080p', // '720p' | '1080p' | '4k'
  fps = 30,
  bitrateMbps = 10,
  videoFormat = 'mp4_studio',
  frameStyle = 'none',
  signal,
  onProgress,
}) {
  if (!window.MediaRecorder) throw new Error('MediaRecorder not supported in this browser.');

  const project = store.project;
  const totalDuration = Math.max(0.5, store.getTotalDuration());
  const firstClip = project.tracks.find((t) => t.id === 'video_main')?.clips[0];
  const firstAsset = firstClip ? store.getAsset(firstClip.assetId) : null;
  const srcW = firstAsset?.width || 1280;
  const srcH = firstAsset?.height || 720;

  const longEdge = targetRes === '4k' ? 3840 : targetRes === '720p' ? 1280 : 1920;
  const maxLong = isVip ? 3840 : 1920;
  const dims = computeExactDimensions({
    srcW,
    srcH,
    templateId: project.canvas.aspect || 'original',
    defaultLongEdge: Math.min(longEdge, maxLong),
    maxLongEdge: maxLong,
  });

  const outFps = Math.min(isVip ? 60 : 30, Number(fps) || 30);
  const vbps = Math.max(2, Number(bitrateMbps) || (isVip ? 14 : 6)) * 1_000_000;

  const offCanvas = document.createElement('canvas');
  offCanvas.width = dims.width;
  offCanvas.height = dims.height;
  const comp = new VideoCompositor(offCanvas);

  const recCanvas = frameStyle && frameStyle !== 'none'
    ? drawSocialFrameOnCanvas(offCanvas, frameStyle, 'Lumina Studio')
    : offCanvas;
  const recCtx = recCanvas !== offCanvas ? recCanvas.getContext('2d') : null;

  const mimeType = pickSupportedMime(videoFormat);
  const stream = recCanvas.captureStream(outFps);
  try {
    audioMixer.ensureReady();
    audioMixer.applyMasterParams(project.audioMaster);
    for (const track of audioMixer.getExportAudioTracks()) stream.addTrack(track);
  } catch {
    // video-only fallback
  }

  const recorderOpts = { videoBitsPerSecond: vbps };
  if (mimeType) recorderOpts.mimeType = mimeType;
  const recorder = new MediaRecorder(stream, recorderOpts);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

  const stopAll = () => {
    audioMixer.stopAllScheduled();
    if (recorder.state !== 'inactive') recorder.stop();
  };
  if (signal) signal.addEventListener('abort', stopAll, { once: true });

  const finishRec = new Promise((resolve, reject) => {
    recorder.onerror = (ev) => reject(ev?.error || new Error('Recorder error'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
  });

  try {
    onProgress?.(0.02, `2% • Rendering ${recCanvas.width}×${recCanvas.height} @ ${outFps}fps…`);
    audioMixer.schedulePlayback(project, 0);
    recorder.start(150);

    const startWall = performance.now();
    const frameInterval = 1000 / outFps;

    await new Promise((resolveLoop) => {
      const step = async () => {
        if (signal?.aborted) { stopAll(); resolveLoop(); return; }
        const elapsed = (performance.now() - startWall) / 1000;
        const t = Math.min(totalDuration, elapsed);
        const active = store.getActiveClipsAt(t);

        let mainVid = null;
        let mainSrcW = srcW;
        let mainSrcH = srcH;
        if (active.mainClip) {
          mainVid = await getVideoForAsset(active.mainClip.assetId, 'main');
          if (mainVid) {
            const targetSrcT = Math.max(0, active.mainClip.sourceIn + (t - active.mainClip.startTime) * (active.mainClip.speed || 1));
            if (Math.abs((mainVid.currentTime || 0) - targetSrcT) > 0.08) {
              try { mainVid.currentTime = targetSrcT; } catch { /* ignore */ }
            }
            mainSrcW = mainVid.videoWidth || srcW;
            mainSrcH = mainVid.videoHeight || srcH;
          }
        }

        const overlayEntries = [];
        for (const ov of active.overlayClips) {
          const ovVid = await getVideoForAsset(ov.assetId, ov.id);
          if (ovVid && ovVid.readyState >= 2) {
            const ovT = Math.max(0, ov.sourceIn + (t - ov.startTime) * (ov.speed || 1));
            if (Math.abs((ovVid.currentTime || 0) - ovT) > 0.08) {
              try { ovVid.currentTime = ovT; } catch { /* ignore */ }
            }
            overlayEntries.push({ clip: ov, source: ovVid });
          }
        }

        comp.compose({
          mainSource: mainVid && mainVid.readyState >= 2 ? mainVid : null,
          mainClip: active.mainClip,
          mainSrcW,
          mainSrcH,
          overlayEntries,
          effectClips: active.effectClips,
          textClips: active.textClips,
          stickerClips: active.stickerClips || [],
          aspect: project.canvas.aspect || 'original',
          canvasBgColor: project.canvas.bgColor || '#090A0D',
          anchors: landmarkTracker?.getAnchors(),
          segMaskCanvas: active.mainClip?.cutout?.enabled ? landmarkTracker?.getMaskCanvas() : null,
          timelineTime: t,
          totalDuration,
          viewMode: 'after',
          forceAfterMode: true,
        });

        if (recCtx) {
          const framed = drawSocialFrameOnCanvas(offCanvas, frameStyle, 'Lumina Studio');
          recCtx.drawImage(framed, 0, 0, recCanvas.width, recCanvas.height);
        }

        const frac = Math.min(0.84, (t / totalDuration) * 0.84);
        onProgress?.(frac, `${Math.round(frac * 100)}% • Mastering frame ${t.toFixed(1)}s / ${totalDuration.toFixed(1)}s`);

        if (t >= totalDuration) {
          stopAll();
          resolveLoop();
          return;
        }
        setTimeout(step, Math.max(8, frameInterval * 0.65));
      };
      step();
    });

    const recordedBlob = await finishRec;
    if (signal?.aborted) throw new Error('Export cancelled');

    // Server FFmpeg H.264/AAC MP4 Studio transcoding when selected
    if (videoFormat === 'mp4_studio' && recordedBlob.size > 0) {
      onProgress?.(0.88, '88% • Encoding universal H.264/AAC .mp4 via FFmpeg…');
      try {
        const qs = new URLSearchParams({
          width: String(recCanvas.width),
          height: String(recCanvas.height),
          fps: String(outFps),
          bitrate: String(bitrateMbps),
        });
        const headers = { 'Content-Type': recordedBlob.type || 'video/webm' };
        if (vipToken) headers['X-VIP-Token'] = vipToken;
        const resp = await fetch(`../api/export/video?${qs.toString()}`, {
          method: 'POST',
          headers,
          body: recordedBlob,
        });
        if (resp.ok) {
          const mp4Blob = await resp.blob();
          const filename = `lumina-pro-${isVip ? 'vip' : 'hd'}-${recCanvas.width}x${recCanvas.height}.mp4`;
          onProgress?.(1.0, `100% • Ready (${(mp4Blob.size / 1048576).toFixed(1)} MB MP4)`);
          triggerDownload(mp4Blob, filename);
          return { filename, size: mp4Blob.size, width: recCanvas.width, height: recCanvas.height, engine: 'ffmpeg-mp4' };
        }
      } catch {
        // Graceful fallback to direct recorded WebM/MP4 below
      }
    }

    const ext = (mimeType || '').includes('mp4') ? 'mp4' : 'webm';
    const filename = `lumina-pro-${isVip ? 'vip' : 'hd'}-${recCanvas.width}x${recCanvas.height}.${ext}`;
    onProgress?.(1.0, `100% • Ready (${(recordedBlob.size / 1048576).toFixed(1)} MB)`);
    triggerDownload(recordedBlob, filename);
    return { filename, size: recordedBlob.size, width: recCanvas.width, height: recCanvas.height, engine: 'client-mediarecorder' };
  } finally {
    audioMixer.stopAllScheduled();
    comp.dispose();
  }
}
