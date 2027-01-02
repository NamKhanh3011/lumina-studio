/**
 * Lumina Studio Pro NLE — Non-Destructive Keyframe Interpolation Engine
 * Supports cubic ease-in-out keyframes for scale, posX, posY, rotation, opacity & volume.
 */

const EXACT_TOLERANCE_SEC = 0.08;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Evaluate all keyframed properties for a clip at `localTimeSec` (time relative to clip.startTime).
 * @param {object} clip
 * @param {number} localTimeSec
 * @returns {Record<string, number>}
 */
export function evaluateClipKeyframes(clip, localTimeSec) {
  const out = {};
  const kfs = clip?.keyframes;
  if (!kfs || typeof kfs !== 'object') return out;
  const lt = Math.max(0, Number(localTimeSec) || 0);

  for (const [prop, rawList] of Object.entries(kfs)) {
    if (!Array.isArray(rawList) || rawList.length === 0) continue;
    const list = rawList.length === 1 ? rawList : [...rawList].sort((a, b) => a.t - b.t);

    if (lt <= list[0].t) {
      out[prop] = Number(list[0].v);
      continue;
    }
    const last = list[list.length - 1];
    if (lt >= last.t) {
      out[prop] = Number(last.v);
      continue;
    }

    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i];
      const b = list[i + 1];
      if (lt >= a.t && lt <= b.t) {
        const span = Math.max(1e-4, b.t - a.t);
        const p = easeInOutCubic((lt - a.t) / span);
        out[prop] = Number(a.v) + (Number(b.v) - Number(a.v)) * p;
        break;
      }
    }
  }
  return out;
}

/**
 * Toggle (add/update or remove) a keyframe for `prop` at `localTimeSec`.
 * Returns 'added' or 'removed'.
 */
export function toggleClipKeyframe(clip, prop, localTimeSec, value) {
  if (!clip) return 'none';
  if (!clip.keyframes || typeof clip.keyframes !== 'object') clip.keyframes = {};
  if (!Array.isArray(clip.keyframes[prop])) clip.keyframes[prop] = [];

  const lt = Number(Math.max(0, localTimeSec).toFixed(3));
  const list = clip.keyframes[prop];
  const existingIdx = list.findIndex((kf) => Math.abs(kf.t - lt) <= EXACT_TOLERANCE_SEC);

  if (existingIdx >= 0) {
    list.splice(existingIdx, 1);
    if (list.length === 0) delete clip.keyframes[prop];
    return 'removed';
  }
  list.push({ t: lt, v: Number(Number(value).toFixed(4)) });
  list.sort((a, b) => a.t - b.t);
  return 'added';
}

/**
 * Query keyframe state at `localTimeSec`: 'exact' | 'has' | 'none'.
 */
export function hasKeyframeAt(clip, prop, localTimeSec) {
  const list = clip?.keyframes?.[prop];
  if (!Array.isArray(list) || list.length === 0) return 'none';
  const lt = Math.max(0, Number(localTimeSec) || 0);
  if (list.some((kf) => Math.abs(kf.t - lt) <= EXACT_TOLERANCE_SEC)) return 'exact';
  return 'has';
}
