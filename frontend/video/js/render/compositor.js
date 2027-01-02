/**
 * Lumina Studio Pro NLE — WebGL2 Multi-Track Compositor & Meitu Face/Body Warp Engine
 * Combines:
 *  - Per-clip Transform (scale, pos, rotate, flipH/V, crop)
 *  - Localized 2D Mesh Warp anchored to Face (468 pts) & Pose (33 pts) landmarks
 *    (Slim Face, V-Line Chin, Enlarge Eyes, Slim Nose, Long Legs, Slim Waist, Narrow Shoulders)
 *  - Meitu Face Beauty (Skin Smooth, Brighten, Blemish Clean, Rosy Blush, Lip Tint, Teeth Whiten)
 *  - Full Color Grading, 6 LUTs, Halation, Spotlight, Film Grain, OCR Micro-Detail Sharpen
 *  - Multi-track Layering: V1 Main + Transitions (crossfade/wipe/zoom/flash) + FX + Auto Cutout
 *    + Text Behind Subject + V2 Overlay/PIP + Foreground Text + Split Curtain / Hold Compare
 */

import { evaluateClipKeyframes } from '../timeline/keyframe-engine.js';

const VERT_SRC = `#version 300 es
precision mediump float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_video;
uniform vec2 u_texelSize;
uniform vec2 u_cropScale;
uniform float u_letterbox;
uniform int u_bypass;

// Color & FX
uniform float u_shadowLift;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_warmth;
uniform float u_clarity;
uniform float u_ocrCrisp;
uniform int u_lut;
uniform float u_halation;
uniform float u_spotlight;
uniform vec2 u_spotPos;
uniform float u_grain;
uniform float u_time;

// Meitu Beauty
uniform float u_skinSmooth;
uniform float u_skinBrighten;
uniform float u_blemishClean;
uniform float u_rosyBlush;
uniform float u_lipTint;
uniform float u_teethWhiten;

// Meitu Face & Body Warp
uniform float u_slimFace;
uniform float u_vLineChin;
uniform float u_enlargeEyes;
uniform float u_slimNose;
uniform float u_longLegs;
uniform float u_slimWaist;
uniform float u_narrowShoulders;

// Landmark anchors (UV 0..1, top-down)
uniform vec2 u_lmLeftCheek;
uniform vec2 u_lmRightCheek;
uniform vec2 u_lmChin;
uniform vec2 u_lmLeftEye;
uniform vec2 u_lmRightEye;
uniform vec2 u_lmNose;
uniform vec2 u_lmMouth;
uniform vec2 u_lmLeftShoulder;
uniform vec2 u_lmRightShoulder;
uniform vec2 u_lmWaist;
uniform vec2 u_lmHip;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Background-safe localized pinch/pull warp
vec2 warpPull(vec2 uv, vec2 center, vec2 target, float radius, float strength) {
  if (abs(strength) < 0.001) return uv;
  float d = length(uv - center);
  float w = exp(-(d * d) / max(0.0004, radius * radius * 0.45));
  return uv - (target - center) * (w * strength);
}

// Localized eye enlarge radial scale
vec2 warpScale(vec2 uv, vec2 center, float radius, float strength) {
  if (abs(strength) < 0.001) return uv;
  vec2 delta = uv - center;
  float d = length(delta);
  if (d >= radius) return uv;
  float t = 1.0 - (d / radius);
  float factor = 1.0 - (strength * 0.34 * t * t);
  return center + delta * factor;
}

vec2 applyMeshWarp(vec2 uv) {
  vec2 wuv = uv;
  vec2 faceCenter = (u_lmLeftCheek + u_lmRightCheek) * 0.5;
  float faceW = max(0.08, length(u_lmRightCheek - u_lmLeftCheek));

  // Slim Face: gently push left & right cheeks inward toward nose bridge
  if (u_slimFace > 0.001) {
    float r = faceW * 0.65;
    wuv = warpPull(wuv, u_lmLeftCheek, faceCenter, r, u_slimFace * 0.14);
    wuv = warpPull(wuv, u_lmRightCheek, faceCenter, r, u_slimFace * 0.14);
  }

  // V-Line Chin: taper jaw toward chin apex & lift subtly
  if (u_vLineChin > 0.001) {
    vec2 jawL = mix(u_lmLeftCheek, u_lmChin, 0.58);
    vec2 jawR = mix(u_lmRightCheek, u_lmChin, 0.58);
    vec2 jawCenter = vec2(u_lmChin.x, (jawL.y + u_lmChin.y) * 0.5 - faceW * 0.06);
    float r = faceW * 0.52;
    wuv = warpPull(wuv, jawL, jawCenter, r, u_vLineChin * 0.15);
    wuv = warpPull(wuv, jawR, jawCenter, r, u_vLineChin * 0.15);
    wuv = warpPull(wuv, u_lmChin, u_lmChin + vec2(0.0, -faceW * 0.08), faceW * 0.38, u_vLineChin * 0.10);
  }

  // Enlarge Eyes
  if (u_enlargeEyes > 0.001) {
    float er = faceW * 0.30;
    wuv = warpScale(wuv, u_lmLeftEye, er, u_enlargeEyes);
    wuv = warpScale(wuv, u_lmRightEye, er, u_enlargeEyes);
  }

  // Slim Nose
  if (u_slimNose > 0.001) {
    vec2 nl = u_lmNose + vec2(-faceW * 0.12, 0.0);
    vec2 nr = u_lmNose + vec2(faceW * 0.12, 0.0);
    float nrRad = faceW * 0.24;
    wuv = warpPull(wuv, nl, u_lmNose, nrRad, u_slimNose * 0.16);
    wuv = warpPull(wuv, nr, u_lmNose, nrRad, u_slimNose * 0.16);
  }

  // Narrow Shoulders
  if (u_narrowShoulders > 0.001) {
    float sw = max(0.14, length(u_lmRightShoulder - u_lmLeftShoulder));
    vec2 shMid = (u_lmLeftShoulder + u_lmRightShoulder) * 0.5;
    wuv = warpPull(wuv, u_lmLeftShoulder, shMid, sw * 0.45, u_narrowShoulders * 0.12);
    wuv = warpPull(wuv, u_lmRightShoulder, shMid, sw * 0.45, u_narrowShoulders * 0.12);
  }

  // Slim Waist
  if (u_slimWaist > 0.001) {
    float ww = max(0.14, length(u_lmRightShoulder - u_lmLeftShoulder) * 0.85);
    vec2 wl = u_lmWaist + vec2(-ww * 0.42, 0.0);
    vec2 wr = u_lmWaist + vec2(ww * 0.42, 0.0);
    wuv = warpPull(wuv, wl, u_lmWaist, ww * 0.46, u_slimWaist * 0.16);
    wuv = warpPull(wuv, wr, u_lmWaist, ww * 0.46, u_slimWaist * 0.16);
  }

  // Long Legs: smooth vertical stretch below hip line
  if (u_longLegs > 0.001 && wuv.y > u_lmHip.y - 0.12) {
    float hipY = clamp(u_lmHip.y - 0.12, 0.35, 0.82);
    float t = clamp((wuv.y - hipY) / max(0.05, 1.0 - hipY), 0.0, 1.0);
    float pull = t * (1.0 - t * 0.55) * u_longLegs * 0.12;
    wuv.y = clamp(wuv.y - pull, 0.0, 1.0);
  }

  return clamp(wuv, 0.0, 1.0);
}

vec3 sampleBase(vec2 uv) {
  vec2 cuv = (uv - 0.5) * u_cropScale + 0.5;
  return texture(u_video, clamp(cuv, 0.0, 1.0)).rgb;
}

vec3 applyLut(vec3 c, int lut) {
  if (lut == 1) { // Teal & Orange
    float y = luma(c);
    c += mix(vec3(0.0, 0.12, 0.17), vec3(0.18, 0.07, -0.05), smoothstep(0.18, 0.78, y)) * 0.72;
    c = mix(c, smoothstep(0.0, 1.0, clamp(c, 0.0, 1.0)), 0.24);
  } else if (lut == 2) { // Kodak 2383
    float y = luma(c);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.34);
    c += vec3(-0.02, 0.01, 0.04) * (1.0 - smoothstep(0.0, 0.55, y));
    c += vec3(0.08, 0.05, -0.03) * smoothstep(0.42, 0.96, y);
    c *= vec3(1.03, 1.0, 0.95);
  } else if (lut == 3) { // Cyber Neon
    float y = luma(c);
    c += mix(vec3(-0.04, 0.10, 0.18), vec3(0.18, -0.02, 0.12), smoothstep(0.28, 0.85, y)) * 0.76;
    c = mix(vec3(luma(c)), c, 1.24);
  } else if (lut == 4) { // Golden Vlog
    float y = luma(c);
    c *= vec3(1.09, 1.02, 0.90);
    c += vec3(0.05, 0.025, -0.02) * smoothstep(0.2, 0.85, y);
    c = mix(c, pow(max(c, vec3(0.0)), vec3(0.94)), 0.35);
  } else if (lut == 5) { // Cinema Noir
    float g = smoothstep(0.04, 0.94, luma(c));
    c = vec3(pow(max(g, 0.0), 1.08)) * vec3(0.98, 0.99, 1.02);
  }
  return clamp(c, 0.0, 1.0);
}

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  if (u_letterbox > 0.0 && (uv.y < u_letterbox || uv.y > 1.0 - u_letterbox)) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  if (u_bypass == 1) {
    outColor = vec4(sampleBase(uv), 1.0);
    return;
  }

  vec2 wuv = applyMeshWarp(uv);
  vec3 c = sampleBase(wuv);

  // Clarity & OCR Crisp Micro-Detail
  float totalClarity = u_clarity + u_ocrCrisp * 1.1;
  if (totalClarity > 0.005) {
    vec2 t = u_texelSize * 1.15;
    vec3 blurFine = (
      sampleBase(wuv + vec2(t.x, 0.0)) + sampleBase(wuv - vec2(t.x, 0.0)) +
      sampleBase(wuv + vec2(0.0, t.y)) + sampleBase(wuv - vec2(0.0, t.y))
    ) * 0.25;
    c = clamp(c + (c - blurFine) * (u_clarity * 1.1 + u_ocrCrisp * 1.35), 0.0, 1.0);
  }

  // Meitu Skin Retouch (Smooth, Blemish Clean, Brighten)
  float skinMask = smoothstep(0.02, 0.14, c.r - c.b) * smoothstep(0.16, 0.72, luma(c)) * (1.0 - smoothstep(0.84, 0.98, luma(c)));
  if (u_skinSmooth > 0.005 || u_blemishClean > 0.005) {
    vec2 bs = u_texelSize * (2.2 + u_blemishClean * 2.4);
    vec3 softS = (
      sampleBase(wuv + vec2(bs.x, 0.0)) + sampleBase(wuv - vec2(bs.x, 0.0)) +
      sampleBase(wuv + vec2(0.0, bs.y)) + sampleBase(wuv - vec2(0.0, bs.y)) +
      sampleBase(wuv + bs) + sampleBase(wuv - bs)
    ) / 6.0;
    float edgeDist = length(c - softS);
    float smoothW = skinMask * (1.0 - smoothstep(0.04, 0.18 + u_blemishClean * 0.08, edgeDist)) * clamp(u_skinSmooth * 0.72 + u_blemishClean * 0.45, 0.0, 0.88);
    c = mix(c, softS, smoothW);
  }
  if (u_skinBrighten > 0.005) {
    c += skinMask * u_skinBrighten * vec3(0.09, 0.085, 0.08);
  }

  // Landmark-anchored Rosy Blush
  if (u_rosyBlush > 0.005) {
    float faceW = max(0.08, length(u_lmRightCheek - u_lmLeftCheek));
    vec2 bl = mix(u_lmLeftCheek, u_lmNose, 0.34) + vec2(0.0, faceW * 0.08);
    vec2 br = mix(u_lmRightCheek, u_lmNose, 0.34) + vec2(0.0, faceW * 0.08);
    float r = faceW * 0.28;
    float m = max(exp(-dot(uv - bl, uv - bl) / (r * r)), exp(-dot(uv - br, uv - br) / (r * r)));
    c = mix(c, c * vec3(1.12, 0.90, 0.94) + vec3(0.11, 0.02, 0.04), m * u_rosyBlush * (0.45 + skinMask * 0.55));
  }

  // Landmark-anchored Lip Tint & Teeth Whiten
  if (u_lipTint > 0.005 || u_teethWhiten > 0.005) {
    float faceW = max(0.08, length(u_lmRightCheek - u_lmLeftCheek));
    vec2 dm = (uv - u_lmMouth) / vec2(faceW * 0.26, faceW * 0.13);
    float mMask = 1.0 - smoothstep(0.4, 1.15, length(dm));
    if (u_lipTint > 0.005) {
      float lipRed = smoothstep(0.04, 0.20, c.r - c.g);
      c = mix(c, c * vec3(1.14, 0.72, 0.80) + vec3(0.12, 0.01, 0.03), mMask * u_lipTint * (0.4 + 0.6 * lipRed));
    }
    if (u_teethWhiten > 0.005) {
      float bright = smoothstep(0.55, 0.86, luma(c));
      float neutral = 1.0 - smoothstep(0.08, 0.28, abs(c.r - c.b));
      vec3 wh = mix(c, vec3(luma(c)) * vec3(1.04, 1.05, 1.08) + 0.04, 0.65);
      c = mix(c, wh, mMask * bright * neutral * u_teethWhiten);
    }
  }

  // Exposure & Shadow Rescue
  c *= exp2(u_exposure);
  if (u_shadowLift > 0.005) {
    float y = luma(c);
    float sm = pow(clamp(1.0 - y, 0.0, 1.0), 2.1);
    vec3 liftRgb = pow(max(c, vec3(0.0001)), vec3(1.0 - 0.36 * u_shadowLift));
    c = mix(c, liftRgb, sm * 0.88 + 0.12 * u_shadowLift) + sm * (u_shadowLift * 0.06);
  }

  // Contrast S-curve
  c = clamp(c, 0.0, 1.0);
  if (abs(u_contrast) > 0.005) {
    vec3 curved = c * c * (3.0 - 2.0 * c);
    c = u_contrast > 0.0 ? mix(c, curved, u_contrast * 0.88) : mix(c, vec3(0.5), -u_contrast * 0.42);
  }

  // Warmth & Saturation
  c.r *= 1.0 + u_warmth * 0.16;
  c.b *= 1.0 - u_warmth * 0.16;
  c = mix(vec3(luma(c)), c, clamp(1.0 + u_saturation, 0.0, 2.2));
  c = applyLut(clamp(c, 0.0, 1.0), u_lut);

  // 35mm Halation Glow
  if (u_halation > 0.005) {
    vec3 glow = vec3(0.0);
    vec2 r1 = u_texelSize * 5.0;
    vec2 dirs[8] = vec2[8](
      vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
      vec2(0.7, 0.7), vec2(-0.7, 0.7), vec2(0.7, -0.7), vec2(-0.7, -0.7)
    );
    for (int i = 0; i < 8; i++) {
      vec3 s1 = sampleBase(wuv + dirs[i] * r1);
      glow += s1 * smoothstep(0.62, 0.98, luma(s1)) * 0.11;
    }
    c += glow * vec3(1.22, 0.68, 0.40) * u_halation;
  }

  // Spotlight & Vignette
  if (u_spotlight > 0.005) {
    vec2 d = (uv - u_spotPos) * vec2(1.25, 1.0);
    float dist = length(d);
    float spot = exp(-dist * dist * 3.8);
    float vig = 1.0 - smoothstep(0.28, 0.98, dist) * (0.42 * u_spotlight);
    c = c * vig + c * spot * (0.42 * u_spotlight) * vec3(1.08, 1.02, 0.94);
  }

  // Film Grain
  if (u_grain > 0.004) {
    c += (hash(uv * vec2(960.0, 540.0) + fract(u_time * 7.13) * 100.0) - 0.5) * u_grain * 0.22;
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const LUT_MAP = { none: 0, teal_orange: 1, kodak_2383: 2, cyber_neon: 3, golden_vlog: 4, noir_bw: 5 };

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || 'Shader compile error';
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

class GLPassRenderer {
  constructor(width = 640, height = 360) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl = null;
    this.ctx2d = null;
    this.program = null;
    this.tex = null;
    this.buf = null;
    this.uniforms = {};
    this.startTime = performance.now();
    this.isWebGL2 = false;

    try {
      const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
      if (gl) {
        this._init(gl);
        this.gl = gl;
        this.isWebGL2 = true;
      }
    } catch {
      this.isWebGL2 = false;
    }
    if (!this.isWebGL2) this.ctx2d = this.canvas.getContext('2d');
  }

  _init(gl) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    this.program = prog;
    gl.useProgram(prog);

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const names = [
      'u_video', 'u_texelSize', 'u_cropScale', 'u_letterbox', 'u_bypass',
      'u_shadowLift', 'u_exposure', 'u_contrast', 'u_saturation', 'u_warmth',
      'u_clarity', 'u_ocrCrisp', 'u_lut', 'u_halation', 'u_spotlight', 'u_spotPos', 'u_grain', 'u_time',
      'u_skinSmooth', 'u_skinBrighten', 'u_blemishClean', 'u_rosyBlush', 'u_lipTint', 'u_teethWhiten',
      'u_slimFace', 'u_vLineChin', 'u_enlargeEyes', 'u_slimNose', 'u_longLegs', 'u_slimWaist', 'u_narrowShoulders',
      'u_lmLeftCheek', 'u_lmRightCheek', 'u_lmChin', 'u_lmLeftEye', 'u_lmRightEye', 'u_lmNose', 'u_lmMouth',
      'u_lmLeftShoulder', 'u_lmRightShoulder', 'u_lmWaist', 'u_lmHip',
    ];
    for (const n of names) this.uniforms[n] = gl.getUniformLocation(prog, n);
  }

  _computeCrop(srcW, srcH, outW, outH, aspect) {
    if (!aspect || aspect === 'original') return { cropX: 1, cropY: 1, letterbox: 0 };
    if (aspect === 'cinema_239' || aspect === '2.39:1') return { cropX: 1, cropY: 1, letterbox: 0.125 };
    const map = {
      ig_post_4x5: 4 / 5, ig_square_1x1: 1, ig_reels_9x16: 9 / 16,
      fb_post_191: 1200 / 630, fb_cover: 1640 / 624, yt_16x9: 16 / 9,
    };
    const desired = map[aspect] || (outW / Math.max(1, outH));
    const srcA = srcW / Math.max(1, srcH);
    return srcA > desired
      ? { cropX: desired / srcA, cropY: 1, letterbox: 0 }
      : { cropX: 1, cropY: srcA / desired, letterbox: 0 };
  }

  renderToCanvas(source, srcW, srcH, outW, outH, aspect, color, retouch, anchors, bypass = false) {
    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }
    if (!this.isWebGL2) {
      const ctx = this.ctx2d;
      ctx.clearRect(0, 0, outW, outH);
      ctx.save();
      if (!bypass) {
        ctx.filter = `brightness(${(1 + (color.exposure || 0) * 0.25 + (color.shadowLift || 0) * 0.1).toFixed(2)}) contrast(${(1 + (color.contrast || 0) * 0.45).toFixed(2)}) saturate(${(1 + (color.saturation || 0)).toFixed(2)})`;
      }
      ctx.drawImage(source, 0, 0, outW, outH);
      ctx.restore();
      return this.canvas;
    }

    const gl = this.gl;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return this.canvas;
    }

    const u = this.uniforms;
    const crop = this._computeCrop(srcW, srcH, outW, outH, aspect);
    gl.uniform1i(u.u_video, 0);
    gl.uniform2f(u.u_texelSize, 1 / Math.max(1, srcW), 1 / Math.max(1, srcH));
    gl.uniform2f(u.u_cropScale, crop.cropX, crop.cropY);
    gl.uniform1f(u.u_letterbox, crop.letterbox);
    gl.uniform1i(u.u_bypass, bypass ? 1 : 0);

    gl.uniform1f(u.u_shadowLift, Number(color.shadowLift || 0));
    gl.uniform1f(u.u_exposure, Number(color.exposure || 0));
    gl.uniform1f(u.u_contrast, Number(color.contrast || 0));
    gl.uniform1f(u.u_saturation, Number(color.saturation || 0));
    gl.uniform1f(u.u_warmth, Number(color.warmth || 0));
    gl.uniform1f(u.u_clarity, Number(color.clarity || 0));
    gl.uniform1f(u.u_ocrCrisp, Number(color.ocrCrisp || 0));
    gl.uniform1i(u.u_lut, LUT_MAP[color.lut] ?? 0);
    gl.uniform1f(u.u_halation, Number(color.halation || 0));
    gl.uniform1f(u.u_spotlight, Number(color.spotlight || 0));
    gl.uniform2f(u.u_spotPos, Number(color.spotX ?? 0.5), Number(color.spotY ?? 0.44));
    gl.uniform1f(u.u_grain, Number(color.grain || 0));
    gl.uniform1f(u.u_time, (performance.now() - this.startTime) * 0.001);

    const r = retouch && retouch.enabled !== false ? retouch : {};
    gl.uniform1f(u.u_skinSmooth, Number(r.skinSmooth || 0));
    gl.uniform1f(u.u_skinBrighten, Number(r.skinBrighten || 0));
    gl.uniform1f(u.u_blemishClean, Number(r.blemishClean || 0));
    gl.uniform1f(u.u_rosyBlush, Number(r.rosyBlush || 0));
    gl.uniform1f(u.u_lipTint, Number(r.lipTint || 0));
    gl.uniform1f(u.u_teethWhiten, Number(r.teethWhiten || 0));
    gl.uniform1f(u.u_slimFace, Number(r.slimFace || 0));
    gl.uniform1f(u.u_vLineChin, Number(r.vLineChin || 0));
    gl.uniform1f(u.u_enlargeEyes, Number(r.enlargeEyes || 0));
    gl.uniform1f(u.u_slimNose, Number(r.slimNose || 0));
    gl.uniform1f(u.u_longLegs, Number(r.longLegs || 0));
    gl.uniform1f(u.u_slimWaist, Number(r.slimWaist || 0));
    gl.uniform1f(u.u_narrowShoulders, Number(r.narrowShoulders || 0));

    const a = anchors || {};
    gl.uniform2f(u.u_lmLeftCheek, ...(a.leftCheek || [0.43, 0.44]));
    gl.uniform2f(u.u_lmRightCheek, ...(a.rightCheek || [0.57, 0.44]));
    gl.uniform2f(u.u_lmChin, ...(a.chin || [0.50, 0.56]));
    gl.uniform2f(u.u_lmLeftEye, ...(a.leftEye || [0.455, 0.39]));
    gl.uniform2f(u.u_lmRightEye, ...(a.rightEye || [0.545, 0.39]));
    gl.uniform2f(u.u_lmNose, ...(a.noseTip || [0.50, 0.44]));
    gl.uniform2f(u.u_lmMouth, ...(a.mouthCenter || [0.50, 0.50]));
    gl.uniform2f(u.u_lmLeftShoulder, ...(a.leftShoulder || [0.35, 0.62]));
    gl.uniform2f(u.u_lmRightShoulder, ...(a.rightShoulder || [0.65, 0.62]));
    gl.uniform2f(u.u_lmWaist, ...(a.waistCenter || [0.50, 0.78]));
    gl.uniform2f(u.u_lmHip, ...(a.hipCenter || [0.50, 0.88]));

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.canvas;
  }

  dispose() {
    if (this.gl) {
      try {
        if (this.tex) this.gl.deleteTexture(this.tex);
        if (this.buf) this.gl.deleteBuffer(this.buf);
        if (this.program) this.gl.deleteProgram(this.program);
        this.gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // ignore
      }
      this.gl = null;
    }
  }
}

export class VideoCompositor {
  /**
   * @param {HTMLCanvasElement} outputCanvas
   */
  constructor(outputCanvas) {
    this.canvas = outputCanvas;
    this.ctx = outputCanvas.getContext('2d');
    this.glPass = new GLPassRenderer(outputCanvas.width || 640, outputCanvas.height || 360);
    this.rawPass = document.createElement('canvas');
    this.rawCtx = this.rawPass.getContext('2d');
    this.cutoutCanvas = document.createElement('canvas');
    this.cutoutCtx = this.cutoutCanvas.getContext('2d');
  }

  _drawTransformed(ctx, img, w, h, transform = {}, opacity = 1.0, extraScale = 1.0) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
    const scale = (Number(transform.scale ?? 1.0)) * extraScale;
    const tx = Number(transform.posX || 0) * w;
    const ty = Number(transform.posY || 0) * h;
    const rot = (Number(transform.rotation || 0) * Math.PI) / 180;
    const sx = (transform.flipH ? -1 : 1) * scale;
    const sy = (transform.flipV ? -1 : 1) * scale;

    ctx.translate(w / 2 + tx, h / 2 + ty);
    ctx.rotate(rot);
    ctx.scale(sx, sy);

    const cl = Math.max(0, Math.min(0.42, Number(transform.cropL || 0)));
    const cr = Math.max(0, Math.min(0.42, Number(transform.cropR || 0)));
    const ct = Math.max(0, Math.min(0.42, Number(transform.cropT || 0)));
    const cb = Math.max(0, Math.min(0.42, Number(transform.cropB || 0)));
    const sw = img.width * (1 - cl - cr);
    const sh = img.height * (1 - ct - cb);
    ctx.drawImage(img, img.width * cl, img.height * ct, sw, sh, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  _drawTextLayer(ctx, textClips, w, h, onlyBehind, timelineTime = 0) {
    for (const clip of textClips) {
      const s = clip.style || {};
      if (Boolean(s.behindSubject) !== onlyBehind) continue;
      const text = String(s.content || '').trim();
      if (!text) continue;
      const localT = Math.max(0, timelineTime - (clip.startTime || 0));
      const kf = evaluateClipKeyframes(clip, localT);
      let animAlpha = 1.0;
      let animY = 0;
      let animScale = 1.0;
      if (clip.animIn && clip.animIn !== 'none' && localT < 0.45) {
        const p = localT / 0.45;
        const e = p * p * (3 - 2 * p);
        if (clip.animIn === 'fade') animAlpha = e;
        else if (clip.animIn === 'pop') { animScale = 0.65 + 0.35 * e; animAlpha = e; }
        else if (clip.animIn === 'slide_up') { animY = (1 - e) * 0.08; animAlpha = e; }
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, Number(kf.opacity ?? clip.opacity ?? 1) * animAlpha));
      const fs = Math.max(14, Math.round((Number(s.fontSize || 46) / 720) * h));
      const ff = s.fontFamily || 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.font = `${s.bold === false ? 500 : 800} ${fs}px ${ff}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const x = w * (0.5 + Number(kf.posX ?? s.xOffset ?? 0));
      const y = h * (0.5 + Number(kf.posY ?? s.yOffset ?? 0) + animY);
      ctx.translate(x, y);
      ctx.scale(animScale, animScale);
      if (s.showBg) {
        const metrics = ctx.measureText(text);
        const padX = fs * 0.45;
        const padY = fs * 0.25;
        ctx.fillStyle = s.bgColor || 'rgba(0,0,0,0.45)';
        ctx.beginPath();
        ctx.roundRect(-metrics.width / 2 - padX, -fs / 2 - padY, metrics.width + padX * 2, fs + padY * 2, fs * 0.22);
        ctx.fill();
      }
      ctx.lineWidth = Math.max(2, fs * 0.08);
      ctx.strokeStyle = 'rgba(0,0,0,0.68)';
      ctx.strokeText(text, 0, 0);
      ctx.fillStyle = s.color || '#ffffff';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
  }

  _drawStickers(ctx, stickerClips, w, h, timelineTime, totalDuration) {
    for (const st of stickerClips) {
      const tf = st.transform || {};
      const scale = Number(tf.scale ?? 1.0);
      const x = w * (0.5 + Number(tf.posX || 0));
      const y = h * (0.5 + Number(tf.posY || 0));
      const rot = (Number(tf.rotation || 0) * Math.PI) / 180;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, Number(st.opacity ?? 1)));
      if (st.shape === 'progress') {
        const prog = Math.max(0, Math.min(1, timelineTime / Math.max(0.5, totalDuration || 1)));
        const barH = Math.max(5, Math.round(h * 0.012));
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = st.color || '#4F7CFF';
        ctx.fillRect(0, h - barH, w * prog, barH);
        ctx.restore();
        continue;
      }
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(scale, scale);
      if (st.shape === 'box') {
        const bw = w * 0.28;
        const bh = h * 0.20;
        ctx.lineWidth = Math.max(3, Math.round(w * 0.006));
        ctx.strokeStyle = st.color || '#4F7CFF';
        ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
      } else if (st.shape === 'arrow') {
        ctx.strokeStyle = st.color || '#F59E0B';
        ctx.fillStyle = st.color || '#F59E0B';
        ctx.lineWidth = Math.max(4, Math.round(w * 0.009));
        ctx.beginPath();
        ctx.moveTo(-w * 0.08, 0);
        ctx.lineTo(w * 0.06, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(w * 0.09, 0);
        ctx.lineTo(w * 0.04, -w * 0.025);
        ctx.lineTo(w * 0.04, w * 0.025);
        ctx.closePath();
        ctx.fill();
      } else if (st.shape === 'blur') {
        const bw = w * 0.24;
        const bh = h * 0.14;
        ctx.fillStyle = 'rgba(18,20,28,0.68)';
        ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
      } else {
        const fs = Math.max(24, Math.round(h * 0.11));
        ctx.font = `${fs}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(st.content || '✨', 0, 0);
      }
      ctx.restore();
    }
  }

  /**
   * Compose a full timeline frame onto `this.canvas`.
   */
  compose({
    mainSource,
    mainClip,
    mainSrcW = 640,
    mainSrcH = 360,
    overlayEntries = [],
    effectClips = [],
    textClips = [],
    stickerClips = [],
    aspect = 'original',
    canvasBgColor = '#090A0D',
    anchors = null,
    segMaskCanvas = null,
    timelineTime = 0,
    totalDuration = 4,
    viewMode = 'after',
    splitX = 0.5,
    forceAfterMode = false,
  }) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    if (!w || !h) return;

    ctx.fillStyle = canvasBgColor || '#090A0D';
    ctx.fillRect(0, 0, w, h);

    if (!mainClip && !overlayEntries.length && !textClips.length && !stickerClips.length) {
      return;
    }

    const effectiveMode = forceAfterMode ? 'after' : viewMode;
    const bypass = effectiveMode === 'before';

    // Handle solid Color Clip or normal Video/Image Clip on V1
    if (mainClip) {
      const mainLocalT = Math.max(0, timelineTime - (mainClip.startTime || 0));
      const mainKf = evaluateClipKeyframes(mainClip, mainLocalT);
      const effTf = { ...(mainClip.transform || {}) };
      if (mainKf.scale !== undefined) effTf.scale = mainKf.scale;
      if (mainKf.posX !== undefined) effTf.posX = mainKf.posX;
      if (mainKf.posY !== undefined) effTf.posY = mainKf.posY;
      if (mainKf.rotation !== undefined) effTf.rotation = mainKf.rotation;
      let effOpacity = mainKf.opacity !== undefined ? mainKf.opacity : (mainClip.opacity ?? 1.0);
      let animScale = 1.0;
      if (mainClip.animIn && mainClip.animIn !== 'none' && mainLocalT < 0.5) {
        const p = mainLocalT / 0.5;
        const e = p * p * (3 - 2 * p);
        if (mainClip.animIn === 'fade') effOpacity *= e;
        else if (mainClip.animIn === 'pop') animScale = 0.72 + 0.28 * e;
        else if (mainClip.animIn === 'slide_up') effTf.posY = Number(effTf.posY || 0) + (1 - e) * 0.14;
      }

      if (mainClip.kind === 'color') {
        ctx.fillStyle = mainClip.bgColor || '#0f172a';
        ctx.fillRect(0, 0, w, h);
        this._drawTextLayer(ctx, textClips, w, h, true, timelineTime);
      } else if (mainSource) {
        const mergedColor = { ...(mainClip.color || {}) };
        for (const fx of effectClips) {
          const k = Math.max(0, Math.min(1, Number(fx.strength ?? 0.75)));
          const d = fx.colorDelta || {};
          mergedColor.contrast = (mergedColor.contrast || 0) + (d.contrast || 0) * k;
          mergedColor.saturation = (mergedColor.saturation || 0) + (d.saturation || 0) * k;
          mergedColor.halation = Math.max(mergedColor.halation || 0, (d.halation || 0) * k);
          mergedColor.spotlight = Math.max(mergedColor.spotlight || 0, (d.spotlight || 0) * k);
          mergedColor.warmth = (mergedColor.warmth || 0) + (d.warmth || 0) * k;
        }

        const graded = this.glPass.renderToCanvas(
          mainSource,
          mainSrcW,
          mainSrcH,
          w,
          h,
          aspect,
          mergedColor,
          mainClip.retouch,
          anchors,
          bypass,
        );

        let transAlpha = 1.0;
        let transWipe = 1.0;
        let transScale = animScale;
        let flashAmount = 0.0;
        const localT = mainLocalT;
        const tDur = Math.max(0.15, Number(mainClip.transitionDuration || 0.45));
        if (mainClip.transitionIn && mainClip.transitionIn !== 'none' && localT < tDur) {
          const p = localT / tDur;
          const eased = p * p * (3 - 2 * p);
          if (mainClip.transitionIn === 'crossfade') transAlpha = eased;
          else if (mainClip.transitionIn === 'wipe') transWipe = eased;
          else if (mainClip.transitionIn === 'zoom') { transScale *= (1.18 - 0.18 * eased); transAlpha = Math.min(1, eased * 1.4); }
          else if (mainClip.transitionIn === 'flash') flashAmount = (1 - p) * 0.85;
        }

        const useCutout = !bypass && mainClip.cutout?.enabled && segMaskCanvas;
        const paintMain = () => {
          if (useCutout) {
            const cmode = mainClip.cutout.mode || 'blur';
            if (cmode === 'solid') {
              ctx.fillStyle = mainClip.cutout.bgColor || '#0e0b16';
              ctx.fillRect(0, 0, w, h);
            } else if (cmode === 'gradient') {
              const g = ctx.createLinearGradient(0, 0, w, h);
              g.addColorStop(0, '#101426');
              g.addColorStop(0.5, '#1e3a5f');
              g.addColorStop(1, '#090a0d');
              ctx.fillStyle = g;
              ctx.fillRect(0, 0, w, h);
            } else {
              ctx.save();
              ctx.filter = 'blur(18px) brightness(0.75)';
              this._drawTransformed(ctx, graded, w, h, effTf, 1.0, 1.08);
              ctx.restore();
            }
            this._drawTextLayer(ctx, textClips, w, h, true, timelineTime);
            if (this.cutoutCanvas.width !== w || this.cutoutCanvas.height !== h) {
              this.cutoutCanvas.width = w;
              this.cutoutCanvas.height = h;
            }
            const cctx = this.cutoutCtx;
            cctx.clearRect(0, 0, w, h);
            cctx.globalCompositeOperation = 'source-over';
            this._drawTransformed(cctx, graded, w, h, effTf, 1.0, transScale);
            cctx.globalCompositeOperation = 'destination-in';
            cctx.drawImage(segMaskCanvas, 0, 0, w, h);
            cctx.globalCompositeOperation = 'source-over';
            ctx.drawImage(this.cutoutCanvas, 0, 0, w, h);
          } else {
            this._drawTransformed(ctx, graded, w, h, effTf, effOpacity * transAlpha, transScale);
            this._drawTextLayer(ctx, textClips, w, h, true, timelineTime);
          }
        };

        if (transWipe < 0.999) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, w * transWipe, h);
          ctx.clip();
          paintMain();
          ctx.restore();
        } else {
          paintMain();
        }

        if (flashAmount > 0.01) {
          ctx.fillStyle = `rgba(255,255,255,${flashAmount.toFixed(3)})`;
          ctx.fillRect(0, 0, w, h);
        }
      }
    }

    // Dynamic V2..Vn Overlay / PIP Clips (supports blendMode & keyframes)
    for (const ov of overlayEntries) {
      if (!ov.source || !ov.clip) continue;
      const ovKf = evaluateClipKeyframes(ov.clip, Math.max(0, timelineTime - (ov.clip.startTime || 0)));
      const ovTf = { ...(ov.clip.transform || {}) };
      if (ovKf.scale !== undefined) ovTf.scale = ovKf.scale;
      if (ovKf.posX !== undefined) ovTf.posX = ovKf.posX;
      if (ovKf.posY !== undefined) ovTf.posY = ovKf.posY;
      if (ovKf.rotation !== undefined) ovTf.rotation = ovKf.rotation;
      const ovOp = ovKf.opacity !== undefined ? ovKf.opacity : (ov.clip.opacity ?? 0.94);
      ctx.save();
      const bm = ov.clip.blendMode || 'normal';
      ctx.globalCompositeOperation = bm === 'normal' ? 'source-over' : bm;
      this._drawTransformed(ctx, ov.source, w, h, ovTf, ovOp, 1.0);
      ctx.restore();
    }

    // Stickers & Shapes
    this._drawStickers(ctx, stickerClips, w, h, timelineTime, totalDuration);

    // Foreground Text / Captions
    this._drawTextLayer(ctx, textClips, w, h, false, timelineTime);

    // Split Curtain
    if (effectiveMode === 'split' && mainSource && mainClip && mainClip.kind !== 'color') {
      const splitPx = Math.round(w * Math.max(0.05, Math.min(0.95, splitX)));
      if (this.rawPass.width !== w || this.rawPass.height !== h) {
        this.rawPass.width = w;
        this.rawPass.height = h;
      }
      const rawImg = this.glPass.renderToCanvas(mainSource, mainSrcW, mainSrcH, w, h, aspect, {}, { enabled: false }, anchors, true);
      this.rawCtx.clearRect(0, 0, w, h);
      this.rawCtx.drawImage(rawImg, 0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitPx, h);
      ctx.clip();
      this._drawTransformed(ctx, this.rawPass, w, h, mainClip.transform, 1.0, 1.0);
      ctx.restore();
    }
  }

  dispose() {
    this.glPass.dispose();
  }
}
