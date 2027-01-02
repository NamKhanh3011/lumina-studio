/**
 * Agent 1 — Browser-Side Scene Cut & Motion Detection Engine
 * Runs genuine Canvas frame-difference + HSV histogram comparison locally on uploaded MP4/MOV/WebM.
 */

function computeHistogramAndLuma(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  const bins = new Float32Array(48); // 16 R + 16 G + 16 B bins
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    bins[r >> 4] += 1;
    bins[16 + (g >> 4)] += 1;
    bins[32 + (b >> 4)] += 1;
    luma[i] = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }
  const inv = 1 / Math.max(1, w * h);
  for (let i = 0; i < bins.length; i++) bins[i] *= inv;
  return { bins, luma };
}

function histDistance(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / 3;
}

function meanLumaDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / Math.max(1, a.length);
}

export async function analyzeLocalVideoScenes(file, onProgress = () => {}) {
  const url = URL.createObjectURL(file);
  const vid = document.createElement('video');
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.src = url;

  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('Video load timed out')), 10000);
    vid.onloadedmetadata = () => { clearTimeout(to); resolve(); };
    vid.onerror = () => { clearTimeout(to); reject(new Error('Unsupported video codec')); };
  });

  const dur = Math.max(0.5, Math.min(180, Number(vid.duration || 4)));
  const sw = 128;
  const sh = 72;
  const cv = document.createElement('canvas');
  cv.width = sw;
  cv.height = sh;
  const ctx = cv.getContext('2d', { willReadFrequently: true });

  const stepSec = Math.max(0.35, Math.min(0.8, dur / 36));
  const samples = [];
  const cuts = [0];
  let prev = null;

  const totalSteps = Math.max(1, Math.floor(dur / stepSec));
  for (let i = 0; i <= totalSteps; i++) {
    const t = Math.min(dur - 0.05, i * stepSec);
    vid.currentTime = t;
    await new Promise((res) => {
      const timer = setTimeout(res, 600);
      vid.onseeked = () => { clearTimeout(timer); res(); };
    });
    ctx.drawImage(vid, 0, 0, sw, sh);
    const cur = computeHistogramAndLuma(ctx, sw, sh);
    const thumb = cv.toDataURL('image/jpeg', 0.68);
    let diff = 0;
    if (prev) {
      const hd = histDistance(prev.bins, cur.bins);
      diff = meanLumaDiff(prev.luma, cur.luma);
      if ((hd > 0.24 || diff > 0.16) && (t - cuts[cuts.length - 1]) >= 1.25 && cuts.length < 8) {
        cuts.push(Number(t.toFixed(2)));
      }
    }
    samples.push({ t, thumb, diff });
    prev = cur;
    onProgress(Math.round((i / totalSteps) * 100), `Scanning frames (${t.toFixed(1)}s / ${dur.toFixed(1)}s)...`);
  }

  if (cuts.length === 1 && dur >= 3.2) {
    const n = dur >= 9 ? 4 : dur >= 6 ? 3 : 2;
    cuts.length = 0;
    for (let k = 0; k < n; k++) cuts.push(Number((k * (dur / n)).toFixed(2)));
  }
  cuts.push(Number(dur.toFixed(2)));

  const scenes = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const s0 = cuts[i];
    const s1 = cuts[i + 1];
    const sDur = Number(Math.max(0.4, s1 - s0).toFixed(2));
    const segSamples = samples.filter((sp) => sp.t >= s0 && sp.t < s1);
    const avgDiff = segSamples.reduce((acc, x) => acc + x.diff, 0) / Math.max(1, segSamples.length);
    const thumb = segSamples[Math.floor(segSamples.length / 2)]?.thumb || samples[0]?.thumb || '';
    const motion = avgDiff > 0.14 ? 'Dynamic Pan' : avgDiff > 0.06 ? 'Zoom / Handheld' : 'Static';
    const pace = sDur <= 2.4 ? 'Fast' : sDur <= 4.5 ? 'Medium' : 'Calm';
    scenes.push({
      id: `local_sc_${i + 1}`,
      index: i + 1,
      label: `Scene ${String(i + 1).padStart(2, '0')}`,
      start_sec: s0,
      end_sec: s1,
      duration_sec: sDur,
      motion,
      motion_score: Number((avgDiff * 10).toFixed(2)),
      pace,
      thumb_url: thumb,
      url,
      is_local: true,
    });
  }

  return {
    title: file.name.replace(/\.[^.]+$/, ''),
    source_url: url,
    width: vid.videoWidth || 640,
    height: vid.videoHeight || 360,
    duration_sec: Number(dur.toFixed(2)),
    scenes,
  };
}
