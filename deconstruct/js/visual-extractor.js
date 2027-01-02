/**
 * Agent 3 — Visual Layer & Color Style / LUT Extractor
 * Extracts dominant 5-color palette, Lumina colorPreset parameters & overlay regions on client Canvas,
 * and invokes Backend GrabCut + TELEA Inpainting API for Subject Cutout & Clean Background.
 */

function toHex(v) {
  return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
}

export function extractColorPresetFromImageUrl(imgUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const cw = 96;
      const ch = 54;
      const cv = document.createElement('canvas');
      cv.width = cw;
      cv.height = ch;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0, cw, ch);
      const data = ctx.getImageData(0, 0, cw, ch).data;

      let sumR = 0; let sumG = 0; let sumB = 0; let sumSat = 0;
      const lumas = [];
      const buckets = new Map();
      const total = cw * ch;
      for (let i = 0; i < total; i++) {
        const p = i * 4;
        const r = data[p]; const g = data[p + 1]; const b = data[p + 2];
        sumR += r / 255; sumG += g / 255; sumB += b / 255;
        const mx = Math.max(r, g, b) / 255;
        const mn = Math.min(r, g, b) / 255;
        sumSat += mx > 0.01 ? (mx - mn) / mx : 0;
        lumas.push(0.2126 * (r / 255) + 0.7152 * (g / 255) + 0.0722 * (b / 255));
        const key = `${r >> 5},${g >> 5},${b >> 5}`;
        buckets.set(key, (buckets.get(key) || 0) + 1);
      }
      lumas.sort((a, b) => a - b);
      const p15 = lumas[Math.floor(total * 0.15)] || 0.15;
      const p85 = lumas[Math.floor(total * 0.85)] || 0.85;
      const meanL = lumas.reduce((a, b) => a + b, 0) / total;
      const meanSat = sumSat / total;
      const warmth = Math.max(-0.5, Math.min(0.5, ((sumR - sumB) / total) * 1.4));
      const palette = Array.from(buckets.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k]) => {
          const [rb, gb, bb] = k.split(',').map(Number);
          return `#${toHex(rb * 32 + 16)}${toHex(gb * 32 + 16)}${toHex(bb * 32 + 16)}`;
        });
      while (palette.length < 5) palette.push('#181B22');

      resolve({
        name: 'Client Extracted Look',
        lut: (sumB / total) > (sumR / total) + 0.08 ? 'cyber_neon' : (warmth > 0.1 ? 'golden_vlog' : 'kodak_2383'),
        shadowLift: Number(Math.max(0, Math.min(0.85, (0.42 - p15) * 1.1)).toFixed(2)),
        exposure: Number(Math.max(-0.5, Math.min(0.5, (0.48 - meanL) * 0.6)).toFixed(2)),
        contrast: Number(Math.max(-0.2, Math.min(0.5, (p85 - p15 - 0.45) * 0.8)).toFixed(2)),
        saturation: Number(Math.max(-0.2, Math.min(0.5, (meanSat - 0.35) * 0.9)).toFixed(2)),
        warmth: Number(warmth.toFixed(2)),
        clarity: 0.25,
        palette,
        stats: {
          highlights: Number(p85.toFixed(2)),
          midtones: Number(meanL.toFixed(2)),
          shadows: Number(p15.toFixed(2)),
          saturation: Number(meanSat.toFixed(2)),
        },
      });
    };
    img.onerror = () => resolve(null);
    img.src = imgUrl;
  });
}

export async function extractVisualLayersBackend(imageDataUrl) {
  const res = await fetch('../api/deconstruct/visual-layers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: imageDataUrl }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `HTTP ${res.status}`);
  }
  return res.json();
}
