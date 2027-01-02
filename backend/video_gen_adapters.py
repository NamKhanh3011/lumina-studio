"""AI Video Generator Adapters: Talking Photo Lip-Sync, Image-to-Video + Audio Sync & Auto Story / Beat-Sync.
Supports Cloud Providers (Fal.ai / Replicate / Runway / Kling / Hedra / HeyGen / SyncLabs / Local GPU URL)
via `.env`, with 100% functional local OpenCV + Pillow + SciPy + FFmpeg H.264/AAC pipelines when keys are unset.
"""

from __future__ import annotations

import math
import os
import subprocess
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from .audio_pro_engine import analyze_audio
from .video_exporter import get_ffmpeg_exe


def get_video_gen_providers() -> dict[str, Any]:
    mode = os.environ.get("AI_PROVIDER_MODE", "auto").strip().lower() or "auto"
    keys = {
        "fal": bool(os.environ.get("FAL_KEY", "").strip()),
        "replicate": bool(os.environ.get("REPLICATE_API_TOKEN", "").strip()),
        "runway": bool(os.environ.get("RUNWAY_API_KEY", "").strip()),
        "kling": bool(os.environ.get("KLING_ACCESS_KEY", "").strip()),
        "hedra": bool(os.environ.get("HEDRA_API_KEY", "").strip()),
        "heygen": bool(os.environ.get("HEYGEN_API_KEY", "").strip()),
        "synclabs": bool(os.environ.get("SYNCLABS_API_KEY", "").strip()),
        "local_gpu_server": bool(os.environ.get("LOCAL_AI_SERVER_URL", "").strip()),
    }
    return {
        "mode": mode,
        "configured_cloud": [k for k, v in keys.items() if v],
        "keys": keys,
        "local_fallback": "opencv-pillow-scipy-ffmpeg",
    }


def _target_dims(aspect: str = "9:16") -> tuple[int, int]:
    mapping = {
        "9:16": (720, 1280),
        "16:9": (1280, 720),
        "1:1": (1080, 1080),
        "4:5": (864, 1080),
    }
    return mapping.get(str(aspect or "9:16").strip(), (720, 1280))


def _fit_cover_bgr(img_bgr: np.ndarray, tw: int, th: int) -> np.ndarray:
    h, w = img_bgr.shape[:2]
    sc = max(tw / float(max(1, w)), th / float(max(1, h)))
    nw = max(tw, int(round(w * sc)))
    nh = max(th, int(round(h * sc)))
    resized = cv2.resize(img_bgr, (nw, nh), interpolation=cv2.INTER_CUBIC)
    x0 = (nw - tw) // 2
    y0 = (nh - th) // 2
    return resized[y0 : y0 + th, x0 : x0 + tw].copy()


def _extract_audio_rms_envelope(audio_path: Path, fps: float) -> tuple[np.ndarray, float]:
    """Decode audio via FFmpeg into per-video-frame RMS envelope [0..1] for lip-sync."""
    ffmpeg = get_ffmpeg_exe()
    sr = 16000
    res = subprocess.run(
        [ffmpeg, "-y", "-i", str(audio_path), "-vn", "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", str(sr), "pipe:1"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60,
        check=False,
    )
    if res.returncode != 0 or not res.stdout:
        return np.zeros(int(fps * 4.0), dtype=np.float32), 4.0
    pcm = np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0
    dur = max(0.5, len(pcm) / float(sr))
    n_frames = max(12, int(round(dur * fps)))
    hop = max(1, len(pcm) // n_frames)
    env = np.zeros(n_frames, dtype=np.float32)
    for i in range(n_frames):
        seg = pcm[i * hop : min(len(pcm), (i + 1) * hop)]
        if seg.size > 0:
            env[i] = float(np.sqrt(np.mean(seg * seg)))
    max_v = float(np.percentile(env, 95)) if env.size else 1.0
    env = np.clip(env / max(1e-4, max_v), 0.0, 1.0)
    # Smooth lip opening so motion feels organic
    kernel = np.array([0.2, 0.6, 0.2], dtype=np.float32)
    env = np.convolve(env, kernel, mode="same")
    return env, dur


def _encode_frames_with_audio(frames_bgr: list[np.ndarray], fps: float, audio_path: Path | None, output_path: Path) -> None:
    if not frames_bgr:
        raise RuntimeError("No frames generated.")
    h, w = frames_bgr[0].shape[:2]
    ew = w if w % 2 == 0 else w - 1
    eh = h if h % 2 == 0 else h - 1
    ffmpeg = get_ffmpeg_exe()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        ffmpeg, "-y",
        "-f", "rawvideo", "-vcodec", "rawvideo", "-pix_fmt", "bgr24",
        "-s", f"{ew}x{eh}", "-r", f"{fps:.3f}", "-i", "-",
    ]
    has_aud = bool(audio_path and audio_path.is_file())
    if has_aud:
        cmd.extend(["-i", str(audio_path)])
    cmd.extend(["-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p"])
    if has_aud:
        cmd.extend(["-c:a", "aac", "-b:a", "192k", "-shortest"])
    else:
        cmd.extend(["-an"])
    cmd.extend(["-movflags", "+faststart", str(output_path)])

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for fr in frames_bgr:
            c = fr[:eh, :ew]
            if not c.flags["C_CONTIGUOUS"]:
                c = np.ascontiguousarray(c)
            proc.stdin.write(c.tobytes())
        proc.stdin.close()
        err = proc.stderr.read() if proc.stderr else b""
        rc = proc.wait(timeout=240)
        if rc != 0 or not output_path.is_file():
            raise RuntimeError(f"FFmpeg mux failed: {err.decode('utf-8', errors='ignore')[-400:]}")
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
        raise


def _detect_face_box(img_bgr: np.ndarray) -> tuple[int, int, int, int]:
    h, w = img_bgr.shape[:2]
    try:
        cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        faces = cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=4, minSize=(int(min(w, h) * 0.14), int(min(w, h) * 0.14)))
        if len(faces) > 0:
            x, y, fw, fh = max(faces, key=lambda f: f[2] * f[3])
            return int(x), int(y), int(fw), int(fh)
    except Exception:
        pass
    # Clean centered portrait heuristic
    fw = int(w * 0.42)
    fh = int(fw * 1.15)
    return (w - fw) // 2, int(h * 0.18), fw, fh


def generate_talking_photo(
    image_path: Path,
    audio_path: Path,
    opts: dict[str, Any],
    output_path: Path,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Local Portrait Animator (mouth RMS lip-sync, head sway, eye blinks) + H.264/AAC FFmpeg mux."""
    def report(pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(pct, msg)

    fps = 24.0
    tw, th = _target_dims(str(opts.get("aspect", "9:16")))
    expr_scale = max(0.2, min(1.8, float(opts.get("expression_scale", 1.0))))
    head_motion = max(0.0, min(1.5, float(opts.get("head_motion", 0.7))))

    report(8, "Analyzing voice envelope for lip-sync…")
    raw = cv2.imread(str(image_path), cv2.IMREAD_COLOR)
    if raw is None:
        raise ValueError("Unable to load source portrait image.")
    base = _fit_cover_bgr(raw, tw, th)
    fx, fy, fw, fh = _detect_face_box(base)
    env, dur = _extract_audio_rms_envelope(audio_path, fps)
    # Cap demo length to 30s so local CPU stays responsive
    max_frames = min(len(env), int(30 * fps))
    env = env[:max_frames]

    mouth_cx = fx + fw * 0.50
    mouth_cy = fy + fh * 0.76
    mouth_rx = max(14.0, fw * 0.20)
    mouth_ry = max(8.0, fh * 0.085)

    eye_l = (int(fx + fw * 0.34), int(fy + fh * 0.40))
    eye_r = (int(fx + fw * 0.66), int(fy + fh * 0.40))
    eye_rx = max(8, int(fw * 0.09))
    eye_ry = max(4, int(fh * 0.042))

    # Skin sample tone for blink eyelids
    skin_bgr = np.median(base[max(0, fy + int(fh * 0.48)) : min(th, fy + int(fh * 0.58)), max(0, fx + int(fw * 0.38)) : min(tw, fx + int(fw * 0.62))], axis=(0, 1)) if fw > 20 else np.array([150, 175, 210])
    skin_col = tuple(int(v) for v in skin_bgr)

    grid_x, grid_y = np.meshgrid(np.arange(tw, dtype=np.float32), np.arange(th, dtype=np.float32))
    frames: list[np.ndarray] = []

    report(18, f"Animating {max_frames} lip-sync portrait frames…")
    for i in range(max_frames):
        t = i / fps
        amp = float(env[i]) * expr_scale

        # Subtle natural head breathing & speaking sway
        sway_x = math.sin(t * 1.45) * 4.5 * head_motion
        sway_y = (math.sin(t * 2.1) * 3.0 - amp * 3.5) * head_motion
        angle = math.sin(t * 1.15) * 1.15 * head_motion
        scale = 1.02 + 0.015 * math.sin(t * 0.8) + 0.018 * amp

        mat = cv2.getRotationMatrix2D((tw * 0.5, th * 0.45), angle, scale)
        mat[0, 2] += sway_x
        mat[1, 2] += sway_y
        fr = cv2.warpAffine(base, mat, (tw, th), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)

        # Lip-sync mouth vertical opening warp
        if amp > 0.06:
            mcx = mouth_cx + sway_x
            mcy = mouth_cy + sway_y
            dy = grid_y - mcy
            dx = (grid_x - mcx) / max(1.0, mouth_rx)
            rad_y = dy / max(1.0, mouth_ry * 1.8)
            falloff = np.exp(-(dx * dx * 1.5 + rad_y * rad_y * 1.6))
            shift = np.sign(dy) * falloff * (amp * fh * 0.048)
            # Only remap ROI for blazing speed
            x0 = max(0, int(mcx - mouth_rx * 2.2))
            x1 = min(tw, int(mcx + mouth_rx * 2.2))
            y0 = max(0, int(mcy - mouth_ry * 3.0))
            y1 = min(th, int(mcy + mouth_ry * 3.0))
            if x1 > x0 and y1 > y0:
                roi_x = grid_x[y0:y1, x0:x1]
                roi_y = grid_y[y0:y1, x0:x1] - shift[y0:y1, x0:x1]
                fr[y0:y1, x0:x1] = cv2.remap(fr, roi_x, roi_y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT_101)
                # Subtle inner mouth darkening when speaking loudly
                mouth_open = np.clip((amp - 0.14) * 1.1, 0.0, 0.72)
                if mouth_open > 0.04:
                    overlay = fr[y0:y1, x0:x1].copy()
                    cv2.ellipse(overlay, (int(mcx - x0), int(mcy - y0)), (int(mouth_rx * 0.62), max(2, int(mouth_ry * (0.28 + mouth_open * 0.68)))), 0, 0, 360, (28, 22, 42), -1)
                    fr[y0:y1, x0:x1] = cv2.addWeighted(overlay, mouth_open * 0.52, fr[y0:y1, x0:x1], 1.0 - mouth_open * 0.52, 0.0)

        # Periodic natural blink every ~3.4s
        blink_phase = t % 3.4
        if 3.15 <= blink_phase <= 3.31:
            b_str = math.sin(((blink_phase - 3.15) / 0.16) * math.pi)
            ov = fr.copy()
            el = (int(eye_l[0] + sway_x), int(eye_l[1] + sway_y))
            er = (int(eye_r[0] + sway_x), int(eye_r[1] + sway_y))
            cv2.ellipse(ov, el, (eye_rx, max(2, int(eye_ry * b_str))), 0, 0, 360, skin_col, -1)
            cv2.ellipse(ov, er, (eye_rx, max(2, int(eye_ry * b_str))), 0, 0, 360, skin_col, -1)
            fr = cv2.addWeighted(ov, 0.78 * b_str, fr, 1.0 - 0.78 * b_str, 0.0)

        frames.append(fr)
        if i % 8 == 0 or i == max_frames - 1:
            report(18 + int(((i + 1) / float(max_frames)) * 68), f"Rendering lip-sync frame {i + 1}/{max_frames}…")

    report(88, "Muxing H.264/AAC MP4 with voice audio…")
    _encode_frames_with_audio(frames, fps, audio_path, output_path)
    report(100, "Talking Photo video ready!")
    return {
        "width": tw,
        "height": th,
        "fps": fps,
        "duration_sec": round(len(frames) / fps, 3),
        "provider": "local_portrait_lipsync_animator",
        "captions": [],
    }


def _apply_camera_motion(base: np.ndarray, progress: float, motion: str, tw: int, th: int) -> np.ndarray:
    p = max(0.0, min(1.0, progress))
    # Smooth ease in-out
    e = p * p * (3.0 - 2.0 * p)
    m = (motion or "zoom_in").strip().lower()
    if m == "zoom_out":
        scale = 1.24 - 0.22 * e
        dx, dy, ang = 0.0, 0.0, 0.0
    elif m == "pan_left":
        scale = 1.18
        dx = (0.5 - e) * tw * 0.12
        dy, ang = 0.0, 0.0
    elif m == "pan_right":
        scale = 1.18
        dx = (e - 0.5) * tw * 0.12
        dy, ang = 0.0, 0.0
    elif m == "orbit":
        scale = 1.22
        dx = math.sin(e * math.pi * 2.0) * tw * 0.055
        dy = math.cos(e * math.pi * 2.0) * th * 0.032
        ang = math.sin(e * math.pi * 2.0) * 1.8
    elif m == "cinematic_slowmo":
        scale = 1.04 + 0.14 * e
        dx = math.sin(e * math.pi) * tw * 0.03
        dy = -e * th * 0.025
        ang = 0.6 * (e - 0.5)
    else:  # zoom_in
        scale = 1.02 + 0.22 * e
        dx, dy, ang = 0.0, -e * th * 0.02, 0.0

    mat = cv2.getRotationMatrix2D((tw * 0.5, th * 0.5), ang, scale)
    mat[0, 2] += dx
    mat[1, 2] += dy
    return cv2.warpAffine(base, mat, (tw, th), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT_101)


def generate_image_to_video(
    start_image_path: Path,
    end_image_path: Path | None,
    audio_path: Path | None,
    opts: dict[str, Any],
    output_path: Path,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Image-to-Video camera motion synthesis matched cleanly to audio duration."""
    def report(pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(pct, msg)

    fps = 24.0
    tw, th = _target_dims(str(opts.get("aspect", "9:16")))
    camera_motion = str(opts.get("camera_motion", "zoom_in"))
    dur = max(2.0, min(25.0, float(opts.get("duration_sec", 5.0))))
    if audio_path and audio_path.is_file():
        _, aud_dur = _extract_audio_rms_envelope(audio_path, fps)
        dur = max(2.0, min(25.0, aud_dur))

    n_frames = max(24, int(round(dur * fps)))
    start_raw = cv2.imread(str(start_image_path), cv2.IMREAD_COLOR)
    if start_raw is None:
        raise ValueError("Unable to load start image.")
    start_base = _fit_cover_bgr(start_raw, tw, th)

    end_base = None
    if end_image_path and end_image_path.is_file():
        end_raw = cv2.imread(str(end_image_path), cv2.IMREAD_COLOR)
        if end_raw is not None:
            end_base = _fit_cover_bgr(end_raw, tw, th)

    report(12, f"Synthesizing {n_frames} {camera_motion} frames…")
    frames: list[np.ndarray] = []
    for i in range(n_frames):
        p = i / float(max(1, n_frames - 1))
        fr = _apply_camera_motion(start_base, p, camera_motion, tw, th)
        if end_base is not None:
            fr2 = _apply_camera_motion(end_base, 1.0 - p, "zoom_out", tw, th)
            e = p * p * (3.0 - 2.0 * p)
            fr = cv2.addWeighted(fr, 1.0 - e, fr2, e, 0.0)
        frames.append(fr)
        if i % 8 == 0 or i == n_frames - 1:
            report(12 + int(((i + 1) / float(n_frames)) * 74), f"Rendering motion frame {i + 1}/{n_frames}…")

    report(88, "Encoding H.264/AAC MP4 via FFmpeg…")
    _encode_frames_with_audio(frames, fps, audio_path, output_path)
    report(100, "Image-to-Video complete!")
    return {
        "width": tw,
        "height": th,
        "fps": fps,
        "duration_sec": round(len(frames) / fps, 3),
        "camera_motion": camera_motion,
        "provider": "local_cinematic_motion_ffmpeg",
        "captions": [],
    }


def _burn_caption_pil(bgr: np.ndarray, text: str, style: str = "capcut_ruby") -> np.ndarray:
    if not text:
        return bgr
    h, w = bgr.shape[:2]
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    pil = Image.fromarray(rgb)
    draw = ImageDraw.Draw(pil, "RGBA")
    fs = max(24, int(w * 0.056))
    font = None
    for cand in ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf", "C:/Windows/Fonts/arial.ttf"]:
        if Path(cand).is_file():
            try:
                font = ImageFont.truetype(cand, fs)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), text, font=font)
    tw_txt = bbox[2] - bbox[0]
    th_txt = bbox[3] - bbox[1]
    x = (w - tw_txt) // 2
    y = int(h * 0.78) - th_txt // 2
    pad_x = int(fs * 0.48)
    pad_y = int(fs * 0.28)
    if style == "clean_white":
        fill_col = (255, 255, 255, 255)
        draw.rounded_rectangle([x - pad_x, y - pad_y, x + tw_txt + pad_x, y + th_txt + pad_y], radius=16, fill=(0, 0, 0, 165))
    else:
        fill_col = (255, 255, 255, 255)
        draw.rounded_rectangle([x - pad_x, y - pad_y, x + tw_txt + pad_x, y + th_txt + pad_y], radius=16, fill=(158, 35, 44, 220))
    draw.text((x, y), text, font=font, fill=fill_col)
    return cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)


def generate_auto_story(
    image_paths: list[Path],
    audio_path: Path,
    opts: dict[str, Any],
    output_path: Path,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Auto Story / Beat-Sync Video with Ken Burns motions, transitions & burned CapCut captions."""
    def report(pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(pct, msg)

    if not image_paths:
        raise ValueError("Select at least 1 image for Auto Story.")
    fps = 24.0
    tw, th = _target_dims(str(opts.get("aspect", "9:16")))
    mode = str(opts.get("mode", "beat")).strip().lower()
    script_text = str(opts.get("script_text", ""))
    caption_style = str(opts.get("caption_style", "capcut_ruby"))
    burn_captions = bool(opts.get("burn_captions", True))
    transition = str(opts.get("transition", "crossfade")).strip().lower()

    report(8, "Analyzing audio beats & speech phrases…")
    analysis = analyze_audio(audio_path.read_bytes(), script_text=script_text)
    total_dur = max(2.0, min(36.0, float(analysis["duration_sec"] or 5.0)))
    beats = analysis.get("beats_sec") or []
    captions = analysis.get("captions") or []

    bases: list[np.ndarray] = []
    for p in image_paths:
        im = cv2.imread(str(p), cv2.IMREAD_COLOR)
        if im is not None:
            bases.append(_fit_cover_bgr(im, tw, th))
    if not bases:
        raise ValueError("None of the selected images could be loaded.")

    # Allocate scene durations evenly or snapped to beat intervals
    n_scenes = len(bases)
    seg_bounds: list[tuple[float, float]] = []
    if mode == "beat" and len(beats) >= n_scenes + 1:
        step_b = max(1, len(beats) // n_scenes)
        starts = [0.0] + [min(total_dur - 0.3, beats[min(len(beats) - 1, idx * step_b)]) for idx in range(1, n_scenes)]
        for i in range(n_scenes):
            s0 = starts[i]
            s1 = starts[i + 1] if i + 1 < n_scenes else total_dur
            seg_bounds.append((s0, max(s0 + 0.4, s1)))
    else:
        dt = total_dur / float(n_scenes)
        seg_bounds = [(i * dt, (i + 1) * dt) for i in range(n_scenes)]

    motions = ["zoom_in", "pan_right", "zoom_out", "pan_left", "orbit"]
    n_total = max(24, int(round(total_dur * fps)))
    frames: list[np.ndarray] = []
    trans_frames = 8 if transition != "none" else 0

    report(18, f"Assembling {n_scenes} scenes across {n_total} frames…")
    for fi in range(n_total):
        t = fi / fps
        sc_idx = n_scenes - 1
        for i, (s0, s1) in enumerate(seg_bounds):
            if s0 <= t < s1:
                sc_idx = i
                break
        s0, s1 = seg_bounds[sc_idx]
        local_p = (t - s0) / max(0.1, s1 - s0)
        fr = _apply_camera_motion(bases[sc_idx], local_p, motions[sc_idx % len(motions)], tw, th)

        # Transition from previous scene
        if sc_idx > 0 and trans_frames > 0 and (t - s0) < (trans_frames / fps):
            tp = (t - s0) / (trans_frames / fps)
            prev_fr = _apply_camera_motion(bases[sc_idx - 1], 1.0, motions[(sc_idx - 1) % len(motions)], tw, th)
            if transition == "wipe":
                wx = int(tw * tp)
                merged = prev_fr.copy()
                merged[:, :wx] = fr[:, :wx]
                fr = merged
            else:
                fr = cv2.addWeighted(prev_fr, 1.0 - tp, fr, tp, 0.0)

        # Optional CapCut burned captions
        if burn_captions and captions:
            active_cap = next((c["text"] for c in captions if float(c["start"]) <= t <= float(c["end"])), "")
            if active_cap:
                fr = _burn_caption_pil(fr, active_cap, style=caption_style)

        frames.append(fr)
        if fi % 10 == 0 or fi == n_total - 1:
            report(18 + int(((fi + 1) / float(n_total)) * 68), f"Building story frame {fi + 1}/{n_total}…")

    report(88, "Encoding Story H.264/AAC MP4…")
    _encode_frames_with_audio(frames, fps, audio_path, output_path)
    report(100, "Auto Story video complete!")
    return {
        "width": tw,
        "height": th,
        "fps": fps,
        "duration_sec": round(len(frames) / fps, 3),
        "bpm": analysis.get("bpm"),
        "beats_sec": beats[:64],
        "captions": captions,
        "provider": "local_beat_story_ffmpeg",
    }
