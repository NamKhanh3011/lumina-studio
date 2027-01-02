/**
 * Lumina Studio Pro NLE — Real-Time Face / Pose Landmarker & Image Segmenter
 * Loads @mediapipe/tasks-vision@0.10.14 dynamically with WebGL GPU delegate (CPU & geometric fallback).
 * Powers Meitu-style Face Sculpt (468 pts), Body Reshape (33 pts), and Auto Cutout tracking.
 */

const MEDIAPIPE_ESM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';

const DEFAULT_ANCHORS = {
  detected: false,
  faceDetected: false,
  poseDetected: false,
  leftCheek: [0.43, 0.44],
  rightCheek: [0.57, 0.44],
  chin: [0.50, 0.56],
  leftEye: [0.455, 0.39],
  rightEye: [0.545, 0.39],
  noseTip: [0.50, 0.44],
  mouthCenter: [0.50, 0.50],
  leftShoulder: [0.35, 0.62],
  rightShoulder: [0.65, 0.62],
  waistCenter: [0.50, 0.78],
  hipCenter: [0.50, 0.88],
};

function lerpPt(prev, next, alpha = 0.35) {
  return [
    prev[0] + (next[0] - prev[0]) * alpha,
    prev[1] + (next[1] - prev[1]) * alpha,
  ];
}

export class LandmarkTracker {
  constructor() {
    this.status = 'idle'; // 'idle' | 'loading' | 'ready' | 'fallback'
    this.vision = null;
    this.faceLandmarker = null;
    this.poseLandmarker = null;
    this.segmenter = null;
    this.anchors = JSON.parse(JSON.stringify(DEFAULT_ANCHORS));
    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = 256;
    this.maskCanvas.height = 144;
    this.maskCtx = this.maskCanvas.getContext('2d');
    this.hasSegMask = false;
    this.lastRunTs = 0;
    this.initPromise = null;
  }

  async ensureLoaded() {
    if (this.status === 'ready' || this.status === 'fallback') return this.status;
    if (this.initPromise) return this.initPromise;

    this.status = 'loading';
    this.initPromise = (async () => {
      try {
        const mod = await import(/* @vite-ignore */ MEDIAPIPE_ESM);
        const { FilesetResolver, FaceLandmarker, PoseLandmarker, ImageSegmenter } = mod;
        const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);

        const tryCreate = async (fn, gpuOpts, cpuOpts) => {
          try {
            return await fn(fileset, gpuOpts);
          } catch {
            return await fn(fileset, cpuOpts);
          }
        };

        this.faceLandmarker = await tryCreate(
          FaceLandmarker.createFromOptions,
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
          },
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
          },
        );

        this.poseLandmarker = await tryCreate(
          PoseLandmarker.createFromOptions,
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numPoses: 1,
          },
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            numPoses: 1,
          },
        );

        this.segmenter = await tryCreate(
          ImageSegmenter.createFromOptions,
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          },
          {
            baseOptions: {
              modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
              delegate: 'CPU',
            },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          },
        );

        this.status = 'ready';
      } catch (err) {
        console.warn('[LandmarkTracker] Using smart geometric fallback:', err?.message || err);
        this.status = 'fallback';
      }
      return this.status;
    })();
    return this.initPromise;
  }

  /**
   * Run tracking at ~18Hz to keep preview locked at 60fps.
   */
  detect(source, nowMs, { needFace = false, needPose = false, needSeg = false } = {}) {
    if (!source) return this.anchors;
    const minInterval = needSeg ? 55 : 48;
    if (nowMs - this.lastRunTs < minInterval) return this.anchors;
    this.lastRunTs = nowMs;

    if (this.status === 'idle' && (needFace || needPose || needSeg)) {
      this.ensureLoaded();
    }

    if (this.status !== 'ready') {
      this.anchors.detected = false;
      this.anchors.faceDetected = false;
      this.anchors.poseDetected = false;
      this.hasSegMask = false;
      return this.anchors;
    }

    const ema = 0.42;
    try {
      if (needFace && this.faceLandmarker) {
        const res = this.faceLandmarker.detectForVideo(source, nowMs);
        const lm = res?.faceLandmarks?.[0];
        if (lm && lm.length >= 400) {
          this.anchors.faceDetected = true;
          this.anchors.detected = true;
          this.anchors.leftCheek = lerpPt(this.anchors.leftCheek, [lm[234].x, lm[234].y], ema);
          this.anchors.rightCheek = lerpPt(this.anchors.rightCheek, [lm[454].x, lm[454].y], ema);
          this.anchors.chin = lerpPt(this.anchors.chin, [lm[152].x, lm[152].y], ema);
          this.anchors.leftEye = lerpPt(this.anchors.leftEye, [lm[159].x, lm[159].y], ema);
          this.anchors.rightEye = lerpPt(this.anchors.rightEye, [lm[386].x, lm[386].y], ema);
          this.anchors.noseTip = lerpPt(this.anchors.noseTip, [lm[1].x, lm[1].y], ema);
          this.anchors.mouthCenter = lerpPt(this.anchors.mouthCenter, [lm[13].x, lm[13].y], ema);
        } else {
          this.anchors.faceDetected = false;
        }
      }

      if (needPose && this.poseLandmarker) {
        const res = this.poseLandmarker.detectForVideo(source, nowMs);
        const pl = res?.landmarks?.[0];
        if (pl && pl.length >= 25) {
          this.anchors.poseDetected = true;
          this.anchors.detected = true;
          const ls = [pl[11].x, pl[11].y];
          const rs = [pl[12].x, pl[12].y];
          const lh = [pl[23].x, pl[23].y];
          const rh = [pl[24].x, pl[24].y];
          const hip = [(lh[0] + rh[0]) * 0.5, (lh[1] + rh[1]) * 0.5];
          const waist = [((ls[0] + rs[0]) * 0.5 + hip[0]) * 0.5, ((ls[1] + rs[1]) * 0.5 + hip[1]) * 0.5];
          this.anchors.leftShoulder = lerpPt(this.anchors.leftShoulder, ls, ema);
          this.anchors.rightShoulder = lerpPt(this.anchors.rightShoulder, rs, ema);
          this.anchors.hipCenter = lerpPt(this.anchors.hipCenter, hip, ema);
          this.anchors.waistCenter = lerpPt(this.anchors.waistCenter, waist, ema);
        } else {
          this.anchors.poseDetected = false;
        }
      }

      if (needSeg && this.segmenter) {
        const seg = this.segmenter.segmentForVideo(source, nowMs);
        const conf = seg?.confidenceMasks?.[0];
        if (conf) {
          const mw = conf.width;
          const mh = conf.height;
          if (this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
            this.maskCanvas.width = mw;
            this.maskCanvas.height = mh;
          }
          const arr = conf.getAsFloat32Array();
          const imgData = this.maskCtx.createImageData(mw, mh);
          const d = imgData.data;
          for (let i = 0; i < mw * mh; i++) {
            const v = Math.max(0, Math.min(255, Math.round(arr[i] * 255)));
            const p = i * 4;
            d[p] = v;
            d[p + 1] = v;
            d[p + 2] = v;
            d[p + 3] = 255;
          }
          this.maskCtx.putImageData(imgData, 0, 0);
          conf.close?.();
          this.hasSegMask = true;
        } else {
          this.hasSegMask = false;
        }
      }
    } catch {
      // Keep previous smoothed anchors on transient frame error
    }
    return this.anchors;
  }

  getAnchors() {
    return this.anchors;
  }

  getMaskCanvas() {
    return this.hasSegMask ? this.maskCanvas : null;
  }
}
