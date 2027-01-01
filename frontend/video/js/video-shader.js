/**
 * CineGrade — Real-Time 60fps WebGL2 GLSL ES 3.00 Video Shader Engine
 * Supports HTMLVideoElement & HTMLCanvasElement sources with Canvas2D fallback.
 */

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
uniform float u_shadowLift;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_warmth;
uniform float u_clarity;
uniform float u_ocrCrisp;
uniform float u_beauty;
uniform int u_lut;
uniform float u_halation;
uniform float u_spotlight;
uniform vec2 u_spotPos;
uniform float u_grain;
uniform float u_time;
uniform float u_splitX;
uniform int u_viewMode; // 0=split, 1=after, 2=before
uniform vec2 u_cropScale;
uniform float u_letterbox; // >0 draws 2.39:1 bars

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 applyLut(vec3 c, int lut) {
  if (lut == 1) { // Teal & Orange
    float y = luma(c);
    vec3 sh = vec3(0.0, 0.12, 0.17);
    vec3 hi = vec3(0.18, 0.07, -0.05);
    c += mix(sh, hi, smoothstep(0.18, 0.78, y)) * 0.75;
    c = clamp(c, 0.0, 1.0);
    c = mix(c, smoothstep(0.0, 1.0, c), 0.25);
  } else if (lut == 2) { // Kodak 2383 Print Film
    float y = luma(c);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.35);
    c += vec3(-0.02, 0.01, 0.04) * (1.0 - smoothstep(0.0, 0.55, y));
    c += vec3(0.08, 0.05, -0.03) * smoothstep(0.42, 0.96, y);
    c = clamp(c * vec3(1.03, 1.0, 0.95), 0.0, 1.0);
  } else if (lut == 3) { // Cyber Neon
    float y = luma(c);
    vec3 cool = vec3(-0.04, 0.10, 0.18);
    vec3 hot = vec3(0.18, -0.02, 0.12);
    c += mix(cool, hot, smoothstep(0.28, 0.85, y)) * 0.78;
    float g = luma(c);
    c = mix(vec3(g), c, 1.24);
  } else if (lut == 4) { // Golden Vlog
    float y = luma(c);
    c *= vec3(1.09, 1.02, 0.90);
    c += vec3(0.05, 0.025, -0.02) * smoothstep(0.2, 0.85, y);
    c = mix(c, pow(max(c, vec3(0.0)), vec3(0.94)), 0.35);
  } else if (lut == 5) { // Cinema Noir B&W
    float g = luma(c);
    g = smoothstep(0.04, 0.94, g);
    g = pow(max(g, 0.0), 1.08);
    c = vec3(g) * vec3(0.98, 0.99, 1.02);
  }
  return clamp(c, 0.0, 1.0);
}

vec3 sampleBase(vec2 uv) {
  vec2 cuv = (uv - 0.5) * u_cropScale + 0.5;
  return texture(u_video, clamp(cuv, 0.0, 1.0)).rgb;
}

void main() {
  // Flip Y so video renders upright
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);

  // Anamorphic 2.39:1 letterbox bars
  if (u_letterbox > 0.0 && (uv.y < u_letterbox || uv.y > 1.0 - u_letterbox)) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 raw = sampleBase(uv);
  bool showOriginal = (u_viewMode == 2) || (u_viewMode == 0 && v_uv.x < u_splitX);
  if (showOriginal) {
    outColor = vec4(raw, 1.0);
    return;
  }

  vec3 c = raw;

  // 1) Clarity + OCR-grade 9-tap multi-scale micro-detail sharpening
  float totalClarity = u_clarity + u_ocrCrisp * 1.1;
  if (totalClarity > 0.005) {
    vec2 t = u_texelSize * 1.15;
    vec3 blurFine = (
      sampleBase(uv + vec2(t.x, 0.0)) +
      sampleBase(uv - vec2(t.x, 0.0)) +
      sampleBase(uv + vec2(0.0, t.y)) +
      sampleBase(uv - vec2(0.0, t.y))
    ) * 0.25;
    vec2 t2 = u_texelSize * 2.6;
    vec3 blurMed = (
      sampleBase(uv + vec2(t2.x, t2.y)) +
      sampleBase(uv + vec2(-t2.x, t2.y)) +
      sampleBase(uv + vec2(t2.x, -t2.y)) +
      sampleBase(uv + vec2(-t2.x, -t2.y))
    ) * 0.25;
    c = clamp(c + (c - blurFine) * (u_clarity * 1.15 + u_ocrCrisp * 1.35) + (c - blurMed) * (u_ocrCrisp * 0.55), 0.0, 1.0);
  }

  // 2) Real-time 60fps Portrait Beauty & Rosy Blush Glow
  if (u_beauty > 0.005) {
    vec2 bs = u_texelSize * 2.4;
    vec3 softS = (
      sampleBase(uv + vec2(bs.x, 0.0)) +
      sampleBase(uv - vec2(bs.x, 0.0)) +
      sampleBase(uv + vec2(0.0, bs.y)) +
      sampleBase(uv - vec2(0.0, bs.y))
    ) * 0.25;
    float skinMask = smoothstep(0.02, 0.14, c.r - c.b) * smoothstep(0.18, 0.72, luma(c)) * (1.0 - smoothstep(0.82, 0.98, luma(c)));
    float edgeDist = length(c - softS);
    float smoothW = skinMask * (1.0 - smoothstep(0.04, 0.16, edgeDist)) * u_beauty * 0.72;
    c = mix(c, softS, smoothW);
    c = mix(c, c * vec3(1.06, 0.99, 1.00) + vec3(0.045, 0.012, 0.018), skinMask * u_beauty * 0.55);
  }

  // 3) Exposure (EV stops)
  c *= exp2(u_exposure);

  // 3) Highlight-safe Shadow Rescue toe lift
  if (u_shadowLift > 0.005) {
    float y = luma(c);
    float shadowMask = pow(clamp(1.0 - y, 0.0, 1.0), 2.1);
    vec3 liftRgb = pow(max(c, vec3(0.0001)), vec3(1.0 - 0.36 * u_shadowLift));
    c = mix(c, liftRgb, shadowMask * 0.88 + 0.12 * u_shadowLift);
    c += shadowMask * (u_shadowLift * 0.065) * vec3(1.0, 0.99, 0.97);
  }

  // 4) Contrast S-curve
  c = clamp(c, 0.0, 1.0);
  if (abs(u_contrast) > 0.005) {
    vec3 curved = c * c * (3.0 - 2.0 * c);
    c = u_contrast > 0.0
      ? mix(c, curved, u_contrast * 0.9)
      : mix(c, vec3(0.5), -u_contrast * 0.45);
  }

  // 5) Warmth & Saturation
  c.r *= 1.0 + u_warmth * 0.16;
  c.b *= 1.0 - u_warmth * 0.16;
  float ySat = luma(c);
  c = mix(vec3(ySat), c, clamp(1.0 + u_saturation, 0.0, 2.2));
  c = clamp(c, 0.0, 1.0);

  // 6) Cinema LUT
  c = applyLut(c, u_lut);

  // 7) 35mm Warm Halation / Film Bloom (9-tap ring on bright highlights)
  if (u_halation > 0.005) {
    vec3 glow = vec3(0.0);
    vec2 r1 = u_texelSize * 5.0;
    vec2 r2 = u_texelSize * 11.0;
    vec2 dirs[8] = vec2[8](
      vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
      vec2(0.7, 0.7), vec2(-0.7, 0.7), vec2(0.7, -0.7), vec2(-0.7, -0.7)
    );
    for (int i = 0; i < 8; i++) {
      vec3 s1 = sampleBase(uv + dirs[i] * r1);
      vec3 s2 = sampleBase(uv + dirs[i] * r2);
      float w1 = smoothstep(0.62, 0.98, luma(s1));
      float w2 = smoothstep(0.68, 1.00, luma(s2));
      glow += s1 * w1 * 0.08 + s2 * w2 * 0.045;
    }
    c += glow * vec3(1.22, 0.68, 0.40) * (u_halation * 1.15);
  }

  // 8) Draggable Key Spotlight + subtle vignette
  if (u_spotlight > 0.005) {
    vec2 d = (uv - u_spotPos) * vec2(1.25, 1.0);
    float dist = length(d);
    float spot = exp(-dist * dist * 3.8);
    float vig = 1.0 - smoothstep(0.28, 0.98, dist) * (0.42 * u_spotlight);
    c = c * vig + c * spot * (0.42 * u_spotlight) * vec3(1.08, 1.02, 0.94);
  }

  // 9) Subtle Film Grain
  if (u_grain > 0.004) {
    float n = hash(uv * vec2(960.0, 540.0) + fract(u_time * 7.13) * 100.0) - 0.5;
    c += n * u_grain * 0.22;
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const LUT_MAP = {
  none: 0,
  teal_orange: 1,
  kodak_2383: 2,
  cyber_neon: 3,
  golden_vlog: 4,
  noir_bw: 5,
};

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

export class VideoShaderEngine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ preserveDrawingBuffer?: boolean, forceAfterMode?: boolean }} [opts]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.forceAfterMode = Boolean(opts.forceAfterMode);
    this.isWebGL2 = false;
    this.gl = null;
    this.ctx2d = null;
    this.program = null;
    this.tex = null;
    this.uniforms = {};
    this.startTime = performance.now();

    try {
      const gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: Boolean(opts.preserveDrawingBuffer),
      });
      if (gl) {
        this._initWebGL(gl);
        this.gl = gl;
        this.isWebGL2 = true;
      }
    } catch {
      this.isWebGL2 = false;
    }

    if (!this.isWebGL2) {
      this.ctx2d = canvas.getContext('2d');
    }
  }

  _initWebGL(gl) {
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
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.tex = tex;
    this.buf = buf;

    const names = [
      'u_video', 'u_texelSize', 'u_shadowLift', 'u_exposure', 'u_contrast',
      'u_saturation', 'u_warmth', 'u_clarity', 'u_ocrCrisp', 'u_beauty', 'u_lut', 'u_halation',
      'u_spotlight', 'u_spotPos', 'u_grain', 'u_time', 'u_splitX',
      'u_viewMode', 'u_cropScale', 'u_letterbox',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(prog, n);
    }
  }

  _computeCrop(srcW, srcH, outW, outH, aspect) {
    if (!aspect || aspect === 'original') {
      return { cropX: 1.0, cropY: 1.0, letterbox: 0.0 };
    }
    if (aspect === '2.39:1' || aspect === 'cinema_239') {
      return { cropX: 1.0, cropY: 1.0, letterbox: 0.125 };
    }
    const targetRatios = {
      ig_post_4x5: 4 / 5,
      ig_square_1x1: 1.0,
      ig_reels_9x16: 9 / 16,
      '9:16': 9 / 16,
      fb_post_191: 1200 / 630,
      fb_cover: 1640 / 624,
      yt_16x9: 16 / 9,
      '16:9': 16 / 9,
    };
    const desiredAspect = targetRatios[aspect] || (outW / Math.max(1, outH));
    const srcAspect = srcW / Math.max(1, srcH);
    if (srcAspect > desiredAspect) {
      return { cropX: desiredAspect / srcAspect, cropY: 1.0, letterbox: 0.0 };
    }
    return { cropX: 1.0, cropY: srcAspect / desiredAspect, letterbox: 0.0 };
  }

  /**
   * @param {HTMLVideoElement | HTMLCanvasElement} source
   * @param {object} params
   * @param {number} [srcW]
   * @param {number} [srcH]
   */
  render(source, params, srcW = 640, srcH = 360) {
    const outW = this.canvas.width;
    const outH = this.canvas.height;
    if (!outW || !outH) return;

    if (!this.isWebGL2) {
      const ctx = this.ctx2d;
      if (!ctx) return;
      ctx.save();
      ctx.filter = `brightness(${(1 + params.exposure * 0.25 + params.shadowLift * 0.12).toFixed(2)}) contrast(${(1 + params.contrast * 0.5).toFixed(2)}) saturate(${(1 + params.saturation).toFixed(2)})`;
      ctx.drawImage(source, 0, 0, outW, outH);
      ctx.restore();
      return;
    }

    const gl = this.gl;
    gl.viewport(0, 0, outW, outH);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return; // frame not yet decoded
    }

    const u = this.uniforms;
    gl.uniform1i(u.u_video, 0);
    gl.uniform2f(u.u_texelSize, 1.0 / Math.max(1, srcW), 1.0 / Math.max(1, srcH));
    gl.uniform1f(u.u_shadowLift, Number(params.shadowLift || 0));
    gl.uniform1f(u.u_exposure, Number(params.exposure || 0));
    gl.uniform1f(u.u_contrast, Number(params.contrast || 0));
    gl.uniform1f(u.u_saturation, Number(params.saturation || 0));
    gl.uniform1f(u.u_warmth, Number(params.warmth || 0));
    gl.uniform1f(u.u_clarity, Number(params.clarity || 0));
    gl.uniform1f(u.u_ocrCrisp, Number(params.ocrCrisp || 0));
    gl.uniform1f(u.u_beauty, Number(params.beauty || 0));
    gl.uniform1i(u.u_lut, LUT_MAP[params.lut] ?? 0);
    gl.uniform1f(u.u_halation, Number(params.halation || 0));
    gl.uniform1f(u.u_spotlight, Number(params.spotlight || 0));
    gl.uniform2f(u.u_spotPos, Number(params.spotX ?? 0.5), Number(params.spotY ?? 0.45));
    gl.uniform1f(u.u_grain, Number(params.grain || 0));
    gl.uniform1f(u.u_time, (performance.now() - this.startTime) * 0.001);
    gl.uniform1f(u.u_splitX, Number(params.splitX ?? 0.5));
    const modeInt = this.forceAfterMode ? 1 : (params.viewMode === 'after' ? 1 : params.viewMode === 'before' ? 2 : 0);
    gl.uniform1i(u.u_viewMode, modeInt);

    const crop = this._computeCrop(srcW, srcH, outW, outH, params.aspect || 'original');
    gl.uniform2f(u.u_cropScale, crop.cropX, crop.cropY);
    gl.uniform1f(u.u_letterbox, crop.letterbox);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose() {
    if (this.gl) {
      try {
        if (this.tex) this.gl.deleteTexture(this.tex);
        if (this.buf) this.gl.deleteBuffer(this.buf);
        if (this.program) this.gl.deleteProgram(this.program);
        const lose = this.gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch {
        // ignore
      }
      this.gl = null;
    }
  }
}
