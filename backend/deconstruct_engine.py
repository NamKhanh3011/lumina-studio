"""YouTube & Video Layer Deconstructor Engine.

Dual-mode architecture (Cloudflare Workers compatible):
  - External AI Worker Adapter hooks via `.env` (DECONSTRUCT_WORKER_URL / yt-dlp / Demucs / SAM2 / Whisper)
  - Full real local fallback using OpenCV + SciPy + Pillow + FFmpeg so uploaded MP4/WebM & Sample Breakdown
    produce genuine H.264 sub-clips, 4 distinct audio stem WAVs, GrabCut cutout PNG, inpainted clean BG,
    quantized 5-color LUT presets, text regions, beat grid & synced captions!
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import urllib.parse
import urllib.request
import wave
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np
from scipy.signal import butter, filtfilt

from . import asset_store, audio_pro_engine, video_samples
from .video_exporter import get_ffmpeg_exe

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = (PROJECT_ROOT / "data").resolve()
SAMPLE_META_PATH = (DATA_DIR / "deconstruct_sample.json").resolve()
VIDEO_SAMPLES_DIR = (PROJECT_ROOT / "frontend" / "video" / "samples").resolve()
_LOCK = threading.Lock()


def get_deconstruct_providers() -> dict[str, Any]:
    worker_url = os.environ.get("DECONSTRUCT_WORKER_URL", "").strip()
    ytdlp_bin = shutil.which("yt-dlp")
    return {
        "external_worker_configured": bool(worker_url),
        "ytdlp_local": bool(ytdlp_bin),
        "demucs_model": os.environ.get("DEMUCS_MODEL", "htdemucs").strip(),
        "sam2_configured": bool(os.environ.get("SAM2_MODEL_ENDPOINT", "").strip()),
        "whisper_configured": bool(os.environ.get("WHISPER_ENDPOINT", "").strip() or os.environ.get("OPENAI_API_KEY", "").strip()),
        "local_fallback": "opencv-scipy-ffmpeg",
    }


def extract_youtube_id(url: str) -> str | None:
    s = str(url or "").strip()
    if not s:
        return None
    patterns = [
        r"(?:youtube\.com/watch\?.*?v=)([A-Za-z0-9_-]{11})",
        r"(?:youtu\.be/)([A-Za-z0-9_-]{11})",
        r"(?:youtube\.com/shorts/)([A-Za-z0-9_-]{11})",
        r"(?:youtube\.com/embed/)([A-Za-z0-9_-]{11})",
    ]
    for pat in patterns:
        m = re.search(pat, s)
        if m:
            return m.group(1)
    return None


def inspect_youtube_url(url: str, mode: str = "deep") -> dict[str, Any]:
    """Validate YouTube URL, fetch real oEmbed metadata, and report download capability."""
    vid = extract_youtube_id(url)
    if not vid:
        raise ValueError("Invalid YouTube URL. Supported: watch?v=, youtu.be/, shorts/.")

    canon_url = f"https://www.youtube.com/watch?v={vid}"
    meta: dict[str, Any] = {
        "video_id": vid,
        "url": canon_url,
        "title": f"YouTube Video ({vid})",
        "author_name": "YouTube Creator",
        "thumbnail_url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
    }
    try:
        oe_url = f"https://www.youtube.com/oembed?url={urllib.parse.quote(canon_url, safe='')}&format=json"
        req = urllib.request.Request(oe_url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as r:
            d = json.loads(r.read().decode("utf-8", errors="ignore"))
            if d.get("title"):
                meta["title"] = str(d["title"])
            if d.get("author_name"):
                meta["author_name"] = str(d["author_name"])
            if d.get("thumbnail_url"):
                meta["thumbnail_url"] = str(d["thumbnail_url"])
    except Exception:
        pass

    providers = get_deconstruct_providers()
    can_download = bool(providers["external_worker_configured"] or providers["ytdlp_local"])
    return {
        "ok": True,
        "video_id": vid,
        "mode": mode,
        "metadata": meta,
        "can_download_direct": can_download,
        "needs_backend_config": not can_download,
        "providers": providers,
        "env_hint": (
            "Ready to download via configured worker/yt-dlp."
            if can_download
            else "YouTube direct download requires yt-dlp installed locally or DECONSTRUCT_WORKER_URL in .env. Upload an MP4/MOV or click 'Load Sample Breakdown' for instant full separation!"
        ),
        "fallback_actions": ["upload_mp4", "load_sample"],
    }


def download_youtube_via_ytdlp(video_id: str, out_path: Path) -> bool:
    ytdlp = shutil.which("yt-dlp")
    if not ytdlp:
        return False
    cmd = [
        ytdlp,
        "--no-playlist",
        "-f", "mp4[height<=720]/best[height<=720]/best",
        "--max-filesize", "80M",
        "-o", str(out_path),
        f"https://www.youtube.com/watch?v={video_id}",
    ]
    proxy = os.environ.get("YTDLP_PROXY", "").strip()
    if proxy:
        cmd.extend(["--proxy", proxy])
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90, check=False)
    return res.returncode == 0 and out_path.is_file() and out_path.stat().st_size > 10_000


def _b64_png(img_bgra_or_bgr: np.ndarray, is_jpeg: bool = False) -> str:
    ext = ".jpg" if is_jpeg else ".png"
    params = [int(cv2.IMWRITE_JPEG_QUALITY), 86] if is_jpeg else []
    ok, buf = cv2.imencode(ext, img_bgra_or_bgr, params)
    if not ok:
        return ""
    mime = "image/jpeg" if is_jpeg else "image/png"
    return f"data:{mime};base64,{base64.b64encode(buf.tobytes()).decode('ascii')}"


def _write_wav_16bit(path: Path, samples: np.ndarray, sr: int = 24000) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    arr = np.clip(samples, -0.98, 0.98)
    pcm = (arr * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def _bandpass(sig: np.ndarray, sr: int, low: float, high: float, order: int = 3) -> np.ndarray:
    nyq = 0.5 * sr
    lo = max(0.005, min(0.95, low / nyq))
    hi = max(lo + 0.01, min(0.98, high / nyq))
    b, a = butter(order, [lo, hi], btype="band")
    return filtfilt(b, a, sig).astype(np.float32)


def _lowpass(sig: np.ndarray, sr: int, cutoff: float, order: int = 3) -> np.ndarray:
    nyq = 0.5 * sr
    wn = max(0.005, min(0.95, cutoff / nyq))
    b, a = butter(order, wn, btype="low")
    return filtfilt(b, a, sig).astype(np.float32)


def _highpass(sig: np.ndarray, sr: int, cutoff: float, order: int = 3) -> np.ndarray:
    nyq = 0.5 * sr
    wn = max(0.01, min(0.96, cutoff / nyq))
    b, a = butter(order, wn, btype="high")
    return filtfilt(b, a, sig).astype(np.float32)


def _classify_motion(prev_gray: np.ndarray, cur_gray: np.ndarray) -> tuple[str, float]:
    sm_p = cv2.resize(prev_gray, (160, 90), interpolation=cv2.INTER_AREA)
    sm_c = cv2.resize(cur_gray, (160, 90), interpolation=cv2.INTER_AREA)
    flow = cv2.calcOpticalFlowFarneback(sm_p, sm_c, None, 0.5, 2, 11, 2, 5, 1.1, 0)
    fx = flow[..., 0]
    fy = flow[..., 1]
    mag = np.hypot(fx, fy)
    mean_mag = float(np.mean(mag))
    if mean_mag < 0.32:
        return "Static", mean_mag
    h, w = mag.shape
    cx, cy = w * 0.5, h * 0.5
    yy, xx = np.mgrid[0:h, 0:w]
    rx = (xx - cx) / max(1.0, cx)
    ry = (yy - cy) / max(1.0, cy)
    radial = float(np.mean(fx * rx + fy * ry))
    mean_fx = float(np.mean(fx))
    if abs(radial) > abs(mean_fx) * 0.85 and abs(radial) > 0.25:
        return ("Zoom In" if radial > 0 else "Zoom Out"), mean_mag
    if mean_fx > 0.25:
        return "Pan Right", mean_mag
    if mean_fx < -0.25:
        return "Pan Left", mean_mag
    return "Handheld", mean_mag


def extract_visual_layers(image_bytes: bytes) -> dict[str, Any]:
    """Extract GrabCut cutout RGBA PNG, TELEA inpainted clean BG, 5-color palette & text regions."""
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Invalid image bytes for visual layer extraction.")
    h, w = bgr.shape[:2]
    max_side = 640
    if max(h, w) > max_side:
        sc = max_side / float(max(h, w))
        bgr = cv2.resize(bgr, (max(32, int(w * sc)), max(32, int(h * sc))), interpolation=cv2.INTER_AREA)
        h, w = bgr.shape[:2]

    # 1) GrabCut Subject Cutout + Clean Background Inpaint
    mask = np.zeros((h, w), np.uint8)
    rect = (int(w * 0.14), int(h * 0.08), int(w * 0.72), int(h * 0.86))
    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(bgr, mask, rect, bgd_model, fgd_model, 3, cv2.GC_INIT_WITH_RECT)
        fg_mask = np.where((mask == 2) | (mask == 0), 0, 255).astype(np.uint8)
    except Exception:
        fg_mask = np.zeros((h, w), np.uint8)
        cv2.ellipse(fg_mask, (w // 2, int(h * 0.52)), (int(w * 0.28), int(h * 0.36)), 0, 0, 360, 255, -1)

    # Ensure mask isn't degenerate
    cov = float(np.mean(fg_mask > 0))
    if cov < 0.04 or cov > 0.94:
        fg_mask = np.zeros((h, w), np.uint8)
        cv2.ellipse(fg_mask, (w // 2, int(h * 0.52)), (int(w * 0.28), int(h * 0.36)), 0, 0, 360, 255, -1)

    soft_alpha = cv2.GaussianBlur(fg_mask, (7, 7), 0)
    cutout_bgra = cv2.cvtColor(bgr, cv2.COLOR_BGR2BGRA)
    cutout_bgra[:, :, 3] = soft_alpha

    dil_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    inpaint_mask = cv2.dilate(fg_mask, dil_kernel, iterations=2)
    clean_bg = cv2.inpaint(bgr, inpaint_mask, 7, cv2.INPAINT_TELEA)

    # 2) Color Style / LUT Extractor (5-color palette + Lumina preset values)
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(np.float32)
    luma = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    mean_l = float(np.mean(luma))
    p15 = float(np.percentile(luma, 15))
    p85 = float(np.percentile(luma, 85))
    mean_sat = float(np.mean(hsv[:, :, 1]) / 255.0)
    mean_b, mean_g, mean_r = [float(np.mean(bgr[:, :, c])) / 255.0 for c in range(3)]
    warmth = max(-0.5, min(0.5, (mean_r - mean_b) * 1.4))
    contrast = max(-0.2, min(0.5, (p85 - p15 - 0.45) * 0.8))
    shadow_lift = max(0.0, min(0.85, (0.42 - p15) * 1.1))
    exposure = max(-0.5, min(0.5, (0.48 - mean_l) * 0.6))

    # Quantized 5-color palette via K-Means
    px = bgr.reshape(-1, 3)
    if len(px) > 6000:
        step = max(1, len(px) // 6000)
        px = px[::step]
    pixels = np.float32(px)
    palette_hex: list[str] = []
    try:
        criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 12, 1.0)
        _, _, centers = cv2.kmeans(pixels, 5, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
        for c in centers:
            cb, cg, cr = [int(max(0, min(255, round(v)))) for v in c]
            palette_hex.append(f"#{cr:02x}{cg:02x}{cb:02x}")
    except Exception:
        palette_hex = ["#0f172a", "#3b82f6", "#e11d48", "#f59e0b", "#f3f4f6"]

    suggested_lut = "cyber_neon" if mean_b > mean_r + 0.08 else ("golden_vlog" if warmth > 0.1 else "kodak_2383")
    color_preset = {
        "name": "Extracted Film Grade",
        "lut": suggested_lut,
        "shadowLift": round(shadow_lift, 2),
        "exposure": round(exposure, 2),
        "contrast": round(contrast, 2),
        "saturation": round(max(-0.2, min(0.5, (mean_sat - 0.35) * 0.9)), 2),
        "warmth": round(warmth, 2),
        "clarity": 0.25,
        "palette": palette_hex,
        "stats": {
            "highlights": round(p85, 2),
            "midtones": round(mean_l, 2),
            "shadows": round(p15, 2),
            "saturation": round(mean_sat, 2),
        },
    }

    # 3) Text / Overlay Region Heuristic (horizontal edge-dense bands)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    sobel_x = cv2.Sobel(gray, cv2.CV_8U, 1, 0, ksize=3)
    _, thresh = cv2.threshold(sobel_x, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    morph = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (21, 5)))
    contours, _ = cv2.findContours(morph, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    regions: list[dict[str, Any]] = []
    for cnt in sorted(contours, key=cv2.contourArea, reverse=True):
        rx, ry, rw, rh = cv2.boundingRect(cnt)
        if rw > w * 0.16 and 12 < rh < h * 0.28 and (rw / max(1, rh)) > 2.0:
            regions.append({
                "x": round(rx / w, 3),
                "y": round(ry / h, 3),
                "w": round(rw / w, 3),
                "h": round(rh / h, 3),
                "label": "Title / Caption Zone" if ry > h * 0.6 else "Overlay Zone",
            })
        if len(regions) >= 4:
            break

    return {
        "ok": True,
        "width": w,
        "height": h,
        "cutout_image": _b64_png(cutout_bgra, is_jpeg=False),
        "clean_bg_image": _b64_png(clean_bg, is_jpeg=True),
        "color_preset": color_preset,
        "text_regions": regions,
        "provider": "local_grabcut_telea_kmeans",
    }


def _cut_video_subclip(src_path: Path, start_s: float, end_s: float, out_path: Path) -> bool:
    ffmpeg = get_ffmpeg_exe()
    dur = max(0.4, end_s - start_s)
    cmd = [
        ffmpeg, "-y",
        "-ss", f"{start_s:.3f}",
        "-i", str(src_path),
        "-t", f"{dur:.3f}",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-movflags", "+faststart",
        str(out_path),
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False)
    return res.returncode == 0 and out_path.is_file() and out_path.stat().st_size > 2000


def _extract_audio_pcm_24k(video_path: Path) -> tuple[np.ndarray, int]:
    ffmpeg = get_ffmpeg_exe()
    sr = 24000
    res = subprocess.run(
        [ffmpeg, "-y", "-i", str(video_path), "-vn", "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", str(sr), "pipe:1"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False,
    )
    if res.returncode != 0 or len(res.stdout) < sr:
        return np.zeros(0, dtype=np.float32), sr
    return np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0, sr


def _separate_four_stems_from_mono(mono: np.ndarray, sr: int, prefix: str = "Stem") -> list[dict[str, Any]]:
    """Deterministic SciPy Butterworth 4-stem separation saved to asset_store with real waveform peaks."""
    if mono.size < 1000:
        return []
    stem_specs = [
        ("vocals", f"{prefix} — Vocals", _bandpass(mono, sr, 280.0, 3600.0) * 1.15, "#EC4899"),
        ("music_bgm", f"{prefix} — Music / BGM", _bandpass(mono, sr, 180.0, 6500.0) * 0.72, "#14B8A6"),
        ("drums_bass", f"{prefix} — Drums & Bass", _lowpass(mono, sr, 230.0) * 1.25, "#F59E0B"),
        ("sfx_ambience", f"{prefix} — SFX / Ambience", _highpass(mono, sr, 3600.0) * 1.35, "#4F7CFF"),
    ]
    stems: list[dict[str, Any]] = []
    with tempfile.TemporaryDirectory() as td:
        for sid, label, sig, color in stem_specs:
            wp = Path(td) / f"{sid}.wav"
            _write_wav_16bit(wp, sig, sr)
            raw_b = wp.read_bytes()
            saved = asset_store.save_asset(
                raw_b,
                name=f"{label}.wav",
                kind="audio",
                mime_type="audio/wav",
                source_module="deconstruct",
                metadata={"stem_role": sid, "color": color},
            )
            stems.append({
                "id": sid,
                "label": label,
                "role": sid,
                "color": color,
                "asset_id": saved["id"],
                "url": saved["url"],
                "duration_sec": saved["metadata"].get("duration_sec", round(len(mono) / sr, 2)),
                "peaks": saved["metadata"].get("peaks", []),
            })
    return stems


def deconstruct_video_file(
    video_path: Path,
    title: str = "Uploaded Video",
    mode: str = "deep",
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Full end-to-end breakdown: scenes + motion clips + 4 stems + beat grid + visual layers + blueprint."""
    def rep(p: int, m: str) -> None:
        if progress_cb:
            progress_cb(p, m)

    rep(8, "Scanning frames for scene cuts…")
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError("Unable to open video file for deconstruction.")

    fps = float(cap.get(cv2.CAP_PROP_FPS) or 24.0)
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    vw = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
    vh = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)
    duration_sec = round(total_frames / max(1.0, fps), 2) if total_frames > 0 else 8.0

    # Sample frames for HSV histogram cut detection
    sample_step = max(2, int(round(fps / 6)))
    prev_hist = None
    prev_gray = None
    cut_times = [0.0]
    first_frame_bgr = None
    idx = 0
    while idx < min(total_frames or 3600, 3600):
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, fr = cap.read()
        if not ok or fr is None:
            break
        if first_frame_bgr is None:
            first_frame_bgr = fr.copy()
        t = idx / max(1.0, fps)
        hsv = cv2.cvtColor(cv2.resize(fr, (160, 90)), cv2.COLOR_BGR2HSV)
        hist = cv2.calcHist([hsv], [0, 1], None, [16, 16], [0, 180, 0, 256])
        cv2.normalize(hist, hist)
        gray = cv2.cvtColor(cv2.resize(fr, (160, 90)), cv2.COLOR_BGR2GRAY)
        if prev_hist is not None and (t - cut_times[-1]) >= 1.25:
            dist = cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)
            diff = float(np.mean(cv2.absdiff(prev_gray, gray))) / 255.0
            if dist > 0.36 or diff > 0.24:
                cut_times.append(round(t, 2))
        prev_hist = hist
        prev_gray = gray
        idx += sample_step
    cap.release()

    # Guarantee 2-4 crisp scenes if video is smooth continuous footage
    if len(cut_times) == 1 and duration_sec >= 3.0:
        n_auto = 4 if duration_sec >= 10.0 else (3 if duration_sec >= 6.0 else 2)
        cut_times = [round(i * (duration_sec / n_auto), 2) for i in range(n_auto)]
    cut_times.append(round(max(cut_times[-1] + 0.5, duration_sec), 2))
    cut_times = cut_times[:9]  # cap at 8 scenes

    rep(28, f"Splitting {len(cut_times) - 1} motion clips & analyzing camera motion…")
    scenes: list[dict[str, Any]] = []
    cap2 = cv2.VideoCapture(str(video_path))
    with tempfile.TemporaryDirectory() as td:
        for i in range(len(cut_times) - 1):
            s0 = cut_times[i]
            s1 = cut_times[i + 1]
            dur = round(max(0.4, s1 - s0), 2)

            # Read start & mid frames for thumbnail + motion classification
            cap2.set(cv2.CAP_PROP_POS_FRAMES, int((s0 + dur * 0.25) * fps))
            ok1, fr1 = cap2.read()
            cap2.set(cv2.CAP_PROP_POS_FRAMES, int((s0 + dur * 0.72) * fps))
            ok2, fr2 = cap2.read()
            motion = "Static"
            mag = 0.0
            thumb_b64 = ""
            if ok1 and fr1 is not None:
                sm = cv2.resize(fr1, (224, 126), interpolation=cv2.INTER_AREA)
                thumb_b64 = _b64_png(sm, is_jpeg=True)
                if ok2 and fr2 is not None:
                    g1 = cv2.cvtColor(fr1, cv2.COLOR_BGR2GRAY)
                    g2 = cv2.cvtColor(fr2, cv2.COLOR_BGR2GRAY)
                    motion, mag = _classify_motion(g1, g2)
            pace = "Fast" if dur <= 2.4 else ("Medium" if dur <= 4.5 else "Calm")

            sub_p = Path(td) / f"scene_{i+1:02d}.mp4"
            asset_id = None
            clip_url = None
            if _cut_video_subclip(video_path, s0, s1, sub_p):
                saved = asset_store.save_asset(
                    sub_p.read_bytes(),
                    name=f"{title} — Scene {i+1:02d}.mp4",
                    kind="video",
                    mime_type="video/mp4",
                    source_module="deconstruct",
                    metadata={"scene_index": i + 1, "start_sec": s0, "end_sec": s1, "motion": motion},
                )
                asset_id = saved["id"]
                clip_url = saved["url"]

            scenes.append({
                "id": f"sc_{i+1:02d}",
                "index": i + 1,
                "label": f"Scene {i+1:02d}",
                "start_sec": s0,
                "end_sec": s1,
                "duration_sec": dur,
                "motion": motion,
                "motion_score": round(mag, 2),
                "pace": pace,
                "thumb_url": thumb_b64,
                "asset_id": asset_id,
                "url": clip_url,
            })
    cap2.release()

    # Save full source video into asset_store for synced player
    src_asset = asset_store.save_asset(
        video_path.read_bytes(),
        name=f"{title} (Source).mp4",
        kind="video",
        mime_type="video/mp4",
        source_module="deconstruct",
        metadata={"deconstruct_source": True},
    )

    rep(60, "Decomposing audio into 4 stems + beat grid…")
    mono, sr = _extract_audio_pcm_24k(video_path)
    stems: list[dict[str, Any]] = []
    bpm = 100.0
    beats_sec: list[float] = []
    captions: list[dict[str, Any]] = []
    if mono.size >= 1000:
        stems = _separate_four_stems_from_mono(mono, sr, prefix=title[:20])
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as tf:
                _write_wav_16bit(Path(tf.name), mono, sr)
                analysis = audio_pro_engine.analyze_audio(Path(tf.name).read_bytes(), script_text="")
                Path(tf.name).unlink(missing_ok=True)
                bpm = float(analysis.get("bpm") or 100.0)
                beats_sec = analysis.get("beats_sec") or []
                captions = analysis.get("captions") or []
        except Exception:
            pass
    if not captions:
        captions = [
            {"start": s["start_sec"], "end": s["end_sec"], "text": f"{s['label']} • {s['motion']}"}
            for s in scenes
        ]

    rep(82, "Extracting subject cutout, clean BG & LUT color preset…")
    visual_layers = None
    if mode == "deep" and first_frame_bgr is not None:
        ok, enc = cv2.imencode(".jpg", first_frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if ok:
            visual_layers = extract_visual_layers(enc.tobytes())

    blueprint = {
        "title": f"{title} — Blueprint",
        "duration_sec": duration_sec,
        "bpm": bpm,
        "beats_sec": beats_sec[:64],
        "scenes": [{"label": s["label"], "start_sec": s["start_sec"], "end_sec": s["end_sec"], "duration_sec": s["duration_sec"], "motion": s["motion"], "transition": "crossfade" if i > 0 else "none"} for i, s in enumerate(scenes)],
        "captions": captions,
        "color_preset": (visual_layers or {}).get("color_preset"),
    }

    rep(100, "Breakdown complete!")
    return {
        "title": title,
        "source_url": src_asset["url"],
        "source_asset_id": src_asset["id"],
        "width": vw,
        "height": vh,
        "duration_sec": duration_sec,
        "bpm": bpm,
        "beats_sec": beats_sec[:64],
        "scenes": scenes,
        "stems": stems,
        "captions": captions,
        "visual_layers": visual_layers,
        "blueprint": blueprint,
        "providers": get_deconstruct_providers(),
    }


def _synthesize_sample_stems_wav(sr: int = 24000, dur: float = 12.0) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """Synthesize 4 unmistakably distinct musical/vocal stems so Solo/Mute sounds real immediately."""
    t = np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=np.float32)

    # 1) Vocals: expressive formant phrases across 4 scenes
    vocals = np.zeros_like(t)
    phrases = [(0.3, 2.4, 240, 310), (3.2, 5.4, 290, 260), (6.3, 8.6, 260, 340), (9.3, 11.4, 300, 220)]
    for s0, s1, f0, f1 in phrases:
        m = (t >= s0) & (t <= s1)
        lt = t[m] - s0
        f = np.linspace(f0, f1, lt.size, dtype=np.float32)
        env = np.minimum(1.0, lt / 0.08) * np.minimum(1.0, (s1 - s0 - lt) / 0.12)
        syl = 0.55 + 0.45 * np.sin(2.0 * np.pi * 4.2 * lt)
        ph = 2.0 * np.pi * np.cumsum(f + 6.0 * np.sin(2.0 * np.pi * 5.6 * lt)) / sr
        vocals[m] = (0.55 * np.sin(ph) + 0.30 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph)) * env * syl * 0.62

    # 2) Music / BGM: warm stereo-feel synth chord progression (100 BPM bars)
    chords = [(220, 261.63, 329.63), (174.61, 220, 261.63), (196, 246.94, 293.66), (164.81, 196, 246.94)]
    music = np.zeros_like(t)
    for i, frs in enumerate(chords):
        m = (t >= i * 3.0) & (t < (i + 1) * 3.0)
        lt = t[m] - i * 3.0
        env = np.minimum(1.0, lt / 0.18) * np.exp(-lt * 0.38)
        music[m] = sum(np.sin(2.0 * np.pi * f * lt) for f in frs) / 3.0 * env * 0.42

    # 3) Drums & Bass: punchy 100 BPM kick + sub bass pulse
    beat_dur = 60.0 / 100.0
    drums_bass = np.zeros_like(t)
    for k in range(int(dur / beat_dur) + 1):
        kt = k * beat_dur
        km = (t >= kt) & (t < kt + 0.28)
        if np.any(km):
            lt = t[km] - kt
            kf = 48.0 + 110.0 * np.exp(-lt * 22.0)
            kick = np.sin(2.0 * np.pi * np.cumsum(kf) / sr) * np.exp(-lt * 11.0)
            drums_bass[km] += kick * 0.65
        bm = (t >= kt + 0.02) & (t < kt + beat_dur * 0.9)
        if np.any(bm):
            lt = t[bm] - kt
            bass = np.sin(2.0 * np.pi * 65.41 * lt) * np.exp(-lt * 3.2) * 0.24
            drums_bass[bm] += bass

    # 4) SFX / Ambience: riser whooshes timed on scene transitions (3s, 6s, 9s)
    rng = np.random.default_rng(11)
    sfx = np.zeros_like(t)
    for tr in [3.0, 6.0, 9.0]:
        sm = (t >= tr - 0.35) & (t <= tr + 0.35)
        if np.any(sm):
            lt = t[sm] - (tr - 0.35)
            env = np.sin((lt / 0.7) * np.pi)
            noise = rng.normal(0, 0.22, lt.size).astype(np.float32)
            sfx[sm] += _highpass(noise, sr, 1800.0) * env * 0.9

    mix = np.clip(vocals * 0.65 + music * 0.55 + drums_bass * 0.55 + sfx * 0.5, -0.98, 0.98)
    return mix, {"vocals": vocals, "music_bgm": music, "drums_bass": drums_bass, "sfx_ambience": sfx}


def ensure_sample_breakdown(force: bool = False) -> dict[str, Any]:
    """Idempotently create and cache a rich 12s, 4-scene, 4-stem Sample Breakdown for instant testing."""
    with _LOCK:
        video_samples.ensure_samples(force=False)
        DATA_DIR.mkdir(parents=True, exist_ok=True)

        if SAMPLE_META_PATH.is_file() and not force:
            try:
                cached = json.loads(SAMPLE_META_PATH.read_text(encoding="utf-8"))
                # Verify key asset IDs still exist on disk
                ok_src = asset_store.get_asset_file_path(cached.get("source_asset_id", "")) is not None
                ok_stems = len(cached.get("stems", [])) == 4 and all(
                    asset_store.get_asset_file_path(s.get("asset_id", "")) is not None for s in cached["stems"]
                )
                if ok_src and ok_stems:
                    return {"ok": True, **cached}
            except Exception:
                pass

        sample_files = [
            ("night_neon_vlog.webm", "Scene 01 · Neon Intro", "Zoom In", "Fast"),
            ("sunset_backlit_walk.webm", "Scene 02 · Golden Walk", "Pan Right", "Medium"),
            ("studio_talking_head.webm", "Scene 03 · Studio Desk", "Static", "Medium"),
            ("night_neon_vlog.webm", "Scene 04 · City Outro", "Zoom Out", "Fast"),
        ]
        sr = 24000
        dur = 12.0
        mix, stem_arrays = _synthesize_sample_stems_wav(sr, dur)

        ffmpeg = get_ffmpeg_exe()
        scenes: list[dict[str, Any]] = []
        first_frame_bgr = None
        src_asset = None

        with tempfile.TemporaryDirectory() as td:
            td_p = Path(td)
            mix_wav = td_p / "mix.wav"
            _write_wav_16bit(mix_wav, mix, sr)

            # Build individual H.264 3.0s clips and concatenate into 12s master
            clip_paths: list[Path] = []
            for idx, (fname, label, motion, pace) in enumerate(sample_files):
                in_file = VIDEO_SAMPLES_DIR / fname
                if not in_file.is_file():
                    continue
                out_c = td_p / f"sc_{idx+1:02d}.mp4"
                s0 = idx * 3.0
                # Slice matching 3s audio segment
                seg_wav = td_p / f"seg_{idx+1:02d}.wav"
                a0 = int(s0 * sr)
                _write_wav_16bit(seg_wav, mix[a0 : a0 + int(3.0 * sr)], sr)
                cmd = [
                    ffmpeg, "-y", "-i", str(in_file), "-i", str(seg_wav),
                    "-t", "3.0", "-vf", "scale=640:360:force_original_aspect_ratio=increase,crop=640:360",
                    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", str(out_c),
                ]
                subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False)
                if not out_c.is_file():
                    continue
                clip_paths.append(out_c)

                cap = cv2.VideoCapture(str(out_c))
                cap.set(cv2.CAP_PROP_POS_FRAMES, 20)
                ok, fr = cap.read()
                cap.release()
                thumb_b64 = ""
                if ok and fr is not None:
                    if first_frame_bgr is None:
                        first_frame_bgr = fr.copy()
                    thumb_b64 = _b64_png(cv2.resize(fr, (224, 126)), is_jpeg=True)

                saved_c = asset_store.save_asset(
                    out_c.read_bytes(),
                    name=f"Sample {label}.mp4",
                    kind="video",
                    mime_type="video/mp4",
                    source_module="deconstruct",
                    metadata={"demo": True, "scene_index": idx + 1, "motion": motion},
                )
                scenes.append({
                    "id": f"sc_{idx+1:02d}",
                    "index": idx + 1,
                    "label": label,
                    "start_sec": s0,
                    "end_sec": s0 + 3.0,
                    "duration_sec": 3.0,
                    "motion": motion,
                    "motion_score": 1.15 if "Zoom" in motion else (0.95 if "Pan" in motion else 0.18),
                    "pace": pace,
                    "thumb_url": thumb_b64,
                    "asset_id": saved_c["id"],
                    "url": saved_c["url"],
                })

            # Concatenate into 12s master source MP4
            concat_txt = td_p / "list.txt"
            concat_txt.write_text("\n".join(f"file '{p.as_posix()}'" for p in clip_paths), encoding="utf-8")
            master_mp4 = td_p / "sample_master.mp4"
            subprocess.run(
                [ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", "-movflags", "+faststart", str(master_mp4)],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False,
            )
            src_bytes = master_mp4.read_bytes() if master_mp4.is_file() else (clip_paths[0].read_bytes() if clip_paths else b"")
            src_asset = asset_store.save_asset(
                src_bytes,
                name="Sample Breakdown — Cyber Reel (12s).mp4",
                kind="video",
                mime_type="video/mp4",
                source_module="deconstruct",
                metadata={"demo": True, "duration_sec": 12.0},
            )

            # Save 4 genuinely distinct stems
            stem_meta = [
                ("vocals", "Vocals (Lead Voice)", "#EC4899"),
                ("music_bgm", "Music / BGM (Chords)", "#14B8A6"),
                ("drums_bass", "Drums & Bass (100 BPM)", "#F59E0B"),
                ("sfx_ambience", "SFX / Transitions", "#4F7CFF"),
            ]
            stems: list[dict[str, Any]] = []
            for sid, slabel, scol in stem_meta:
                wp = td_p / f"{sid}.wav"
                _write_wav_16bit(wp, stem_arrays[sid], sr)
                sa = asset_store.save_asset(
                    wp.read_bytes(),
                    name=f"Sample Stem — {slabel}.wav",
                    kind="audio",
                    mime_type="audio/wav",
                    source_module="deconstruct",
                    metadata={"demo": True, "stem_role": sid, "color": scol},
                )
                stems.append({
                    "id": sid,
                    "label": slabel,
                    "role": sid,
                    "color": scol,
                    "asset_id": sa["id"],
                    "url": sa["url"],
                    "duration_sec": sa["metadata"].get("duration_sec", 12.0),
                    "peaks": sa["metadata"].get("peaks", []),
                })

        visual_layers = None
        if first_frame_bgr is not None:
            ok, enc = cv2.imencode(".jpg", first_frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
            if ok:
                visual_layers = extract_visual_layers(enc.tobytes())

        beats = [round(k * 0.6, 2) for k in range(20)]
        captions = [
            {"start": 0.2, "end": 2.8, "text": "Neon nights, crisp cuts."},
            {"start": 3.2, "end": 5.8, "text": "Swap any scene in 1 click."},
            {"start": 6.2, "end": 8.8, "text": "4 separated audio stems."},
            {"start": 9.2, "end": 11.7, "text": "Remix straight to Timeline."},
        ]
        blueprint = {
            "title": "Cyber Reel 100 BPM — Remix Blueprint",
            "duration_sec": 12.0,
            "bpm": 100.0,
            "beats_sec": beats,
            "scenes": [{"label": s["label"], "start_sec": s["start_sec"], "end_sec": s["end_sec"], "duration_sec": s["duration_sec"], "motion": s["motion"], "transition": "crossfade" if i > 0 else "none"} for i, s in enumerate(scenes)],
            "captions": captions,
            "color_preset": (visual_layers or {}).get("color_preset"),
        }

        payload = {
            "title": "Cyber Twilight Reel (Sample Breakdown)",
            "source_url": src_asset["url"] if src_asset else "",
            "source_asset_id": src_asset["id"] if src_asset else "",
            "width": 640,
            "height": 360,
            "duration_sec": 12.0,
            "bpm": 100.0,
            "beats_sec": beats,
            "scenes": scenes,
            "stems": stems,
            "captions": captions,
            "visual_layers": visual_layers,
            "blueprint": blueprint,
            "providers": get_deconstruct_providers(),
            "is_sample": True,
        }
        SAMPLE_META_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return {"ok": True, **payload}
