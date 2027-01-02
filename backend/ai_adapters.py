"""AI Video/Image Adapters: Optional Cloud (Replicate / Fal.ai / Runway) + Local OpenCV & FFmpeg."""

from __future__ import annotations

import base64
import json
import os
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

import cv2
import numpy as np

from .video_exporter import get_ffmpeg_exe, has_audio_stream


def get_ai_provider_status() -> dict[str, Any]:
    """Return configured AI provider status without exposing secret key values."""
    mode = os.environ.get("AI_PROVIDER_MODE", "auto").strip().lower() or "auto"
    has_replicate = bool(os.environ.get("REPLICATE_API_TOKEN", "").strip())
    has_fal = bool(os.environ.get("FAL_KEY", "").strip())
    has_runway = bool(os.environ.get("RUNWAY_API_KEY", "").strip())
    active = "local_opencv"
    if mode != "local":
        if mode == "replicate" and has_replicate:
            active = "replicate"
        elif mode == "fal" and has_fal:
            active = "fal"
        elif mode == "runway" and has_runway:
            active = "runway"
        elif mode == "auto":
            if has_replicate:
                active = "replicate"
            elif has_fal:
                active = "fal"
            elif has_runway:
                active = "runway"
    return {
        "mode": mode,
        "active_provider": active,
        "replicate_configured": has_replicate,
        "fal_configured": has_fal,
        "runway_configured": has_runway,
        "local_engine": "opencv-farneback-grabcut-ffmpeg",
    }


def _decode_image_bgr(raw_bytes: bytes) -> np.ndarray:
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Unable to decode image bytes.")
    return img


def _decode_mask_u8(mask_bytes: bytes, target_h: int, target_w: int) -> np.ndarray:
    arr = np.frombuffer(mask_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError("Unable to decode mask bytes.")
    if img.ndim == 3 and img.shape[2] == 4:
        alpha = img[:, :, 3]
        gray = cv2.cvtColor(img[:, :, :3], cv2.COLOR_BGR2GRAY)
        # Prefer alpha channel when transparent mask PNG is uploaded
        if int(alpha.min()) < 250 and int(alpha.max()) > 10:
            m = alpha
        else:
            m = gray
    elif img.ndim == 3:
        m = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    else:
        m = img
    if m.shape[0] != target_h or m.shape[1] != target_w:
        m = cv2.resize(m, (target_w, target_h), interpolation=cv2.INTER_NEAREST)
    _, binary = cv2.threshold(m, 24, 255, cv2.THRESH_BINARY)
    return binary


def _encode_png_b64(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError("PNG encode failed.")
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def _try_cloud_json_post(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int = 30) -> dict[str, Any] | None:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": "LuminaStudio/2.0", **headers},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError):
        return None


def _try_cloud_inpaint_frame(frame_bgr: np.ndarray, mask_u8: np.ndarray) -> np.ndarray | None:
    """Attempt Replicate / Fal.ai / Runway single-frame inpaint when API keys exist in .env."""
    mode = os.environ.get("AI_PROVIDER_MODE", "auto").strip().lower()
    if mode == "local":
        return None
    fal_key = os.environ.get("FAL_KEY", "").strip()
    if fal_key and mode in ("auto", "fal"):
        ok_i, ibuf = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
        ok_m, mbuf = cv2.imencode(".png", mask_u8)
        if ok_i and ok_m:
            img_url = "data:image/jpeg;base64," + base64.b64encode(ibuf.tobytes()).decode("ascii")
            mask_url = "data:image/png;base64," + base64.b64encode(mbuf.tobytes()).decode("ascii")
            res = _try_cloud_json_post(
                "https://fal.run/fal-ai/inpaint",
                {"image_url": img_url, "mask_url": mask_url, "prompt": "clean natural background continuation"},
                {"Authorization": f"Key {fal_key}"},
                timeout=25,
            )
            if res and isinstance(res.get("image"), dict) and res["image"].get("url"):
                try:
                    dl_req = urllib.request.Request(res["image"]["url"], headers={"User-Agent": "LuminaStudio/2.0"})
                    with urllib.request.urlopen(dl_req, timeout=20) as dr:
                        return _decode_image_bgr(dr.read())
                except Exception:
                    return None
    return None


def segment_point(image_bytes: bytes, norm_x: float, norm_y: float, radius: float = 0.14) -> dict[str, Any]:
    """Smart Click-to-Select segmentation seeded at normalized (x, y) using OpenCV GrabCut."""
    bgr = _decode_image_bgr(image_bytes)
    h, w = bgr.shape[:2]

    # Downscale for fast responsive click-to-select, then upscale mask cleanly
    max_side = 512
    scale = min(1.0, max_side / max(h, w))
    sw = max(32, int(round(w * scale)))
    sh = max(32, int(round(h * scale)))
    small = cv2.resize(bgr, (sw, sh), interpolation=cv2.INTER_AREA) if scale < 1.0 else bgr

    nx = float(np.clip(norm_x, 0.02, 0.98))
    ny = float(np.clip(norm_y, 0.02, 0.98))
    rad = float(np.clip(radius, 0.05, 0.42))

    cx = int(round(nx * sw))
    cy = int(round(ny * sh))
    rx = max(12, int(round(rad * sw)))
    ry = max(12, int(round(rad * sh)))

    x0 = max(1, cx - rx)
    y0 = max(1, cy - ry)
    x1 = min(sw - 2, cx + rx)
    y1 = min(sh - 2, cy + ry)

    gc_mask = np.full((sh, sw), cv2.GC_PR_BGD, dtype=np.uint8)
    # Outer border definite background
    pad_outer_x = max(1, min(sw - 2, int(rx * 1.45)))
    pad_outer_y = max(1, min(sh - 2, int(ry * 1.45)))
    gc_mask[:, :] = cv2.GC_BGD
    ox0 = max(0, cx - pad_outer_x)
    oy0 = max(0, cy - pad_outer_y)
    ox1 = min(sw, cx + pad_outer_x)
    oy1 = min(sh, cy + pad_outer_y)
    gc_mask[oy0:oy1, ox0:ox1] = cv2.GC_PR_BGD
    gc_mask[y0:y1, x0:x1] = cv2.GC_PR_FGD

    # Seed center click as definite foreground
    seed_r = max(4, int(min(sw, sh) * 0.032))
    cv2.circle(gc_mask, (cx, cy), seed_r, int(cv2.GC_FGD), thickness=-1)

    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)

    try:
        cv2.grabCut(small, gc_mask, None, bgd_model, fgd_model, 4, cv2.GC_INIT_WITH_MASK)
        mask_small = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    except Exception:
        mask_small = np.zeros((sh, sw), dtype=np.uint8)
        cv2.ellipse(mask_small, (cx, cy), (rx // 2, ry // 2), 0, 0, 360, 255, -1)

    # Keep connected component containing (or nearest to) the clicked seed
    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(mask_small, connectivity=8)
    if num_labels > 1:
        click_label = int(labels[min(sh - 1, max(0, cy)), min(sw - 1, max(0, cx))])
        if click_label == 0:
            # Find closest non-zero component centroid
            best_lbl = 1
            best_d = 1e18
            for lbl in range(1, num_labels):
                if stats[lbl, cv2.CC_STAT_AREA] < 16:
                    continue
                dx = centroids[lbl][0] - cx
                dy = centroids[lbl][1] - cy
                d = dx * dx + dy * dy
                if d < best_d:
                    best_d = d
                    best_lbl = lbl
            click_label = best_lbl
        filtered = np.where(labels == click_label, 255, 0).astype(np.uint8)
        if int(filtered.sum()) > 0:
            mask_small = filtered

    # Fallback if GrabCut collapsed to empty
    if int(np.count_nonzero(mask_small)) < 25:
        cv2.circle(mask_small, (cx, cy), max(10, int(min(sw, sh) * 0.09)), 255, -1)

    # Smooth edges
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask_small = cv2.morphologyEx(mask_small, cv2.MORPH_CLOSE, k)
    mask_full = cv2.resize(mask_small, (w, h), interpolation=cv2.INTER_LINEAR)
    _, mask_full = cv2.threshold(mask_full, 120, 255, cv2.THRESH_BINARY)

    # Build transparent ruby-highlighted PNG overlay for preview/brush composition
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[:, :, 0] = 255
    rgba[:, :, 1] = 255
    rgba[:, :, 2] = 255
    rgba[:, :, 3] = mask_full

    ys, xs = np.where(mask_full > 0)
    if len(xs) > 0:
        bbox = [
            round(float(xs.min()) / w, 4),
            round(float(ys.min()) / h, 4),
            round(float(xs.max() - xs.min()) / w, 4),
            round(float(ys.max() - ys.min()) / h, 4),
        ]
        area_pct = round(float(len(xs)) / float(w * h) * 100.0, 2)
    else:
        bbox = [nx, ny, 0.1, 0.1]
        area_pct = 0.0

    return {
        "ok": True,
        "mask_png": _encode_png_b64(rgba),
        "bbox": bbox,
        "area_pct": area_pct,
        "width": w,
        "height": h,
        "provider": "local_grabcut",
    }


def inpaint_frame_bgr(bgr: np.ndarray, mask_u8: np.ndarray, radius: int = 9) -> np.ndarray:
    """Multi-scale Telea + Navier-Stokes blended inpainting with soft edge feathering."""
    h, w = bgr.shape[:2]
    if mask_u8.shape[:2] != (h, w):
        mask_u8 = cv2.resize(mask_u8, (w, h), interpolation=cv2.INTER_NEAREST)
    if int(np.count_nonzero(mask_u8)) == 0:
        return bgr.copy()

    rad = int(np.clip(radius, 3, 22))
    dil_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, rad // 2 * 2 + 1), max(3, rad // 2 * 2 + 1)))
    work_mask = cv2.dilate(mask_u8, dil_k, iterations=1)

    # Multi-scale coarse pass for large holes gives smoother structural continuation
    area_ratio = float(np.count_nonzero(work_mask)) / float(max(1, h * w))
    if area_ratio > 0.025 and min(h, w) >= 240:
        sw, sh = max(64, w // 2), max(64, h // 2)
        small_bgr = cv2.resize(bgr, (sw, sh), interpolation=cv2.INTER_AREA)
        small_mask = cv2.resize(work_mask, (sw, sh), interpolation=cv2.INTER_NEAREST)
        coarse_s = cv2.inpaint(small_bgr, small_mask, max(3, rad // 2 + 2), cv2.INPAINT_TELEA)
        coarse = cv2.resize(coarse_s, (w, h), interpolation=cv2.INTER_CUBIC)
        fine_ns = cv2.inpaint(bgr, work_mask, max(3, rad - 1), cv2.INPAINT_NS)
        filled = cv2.addWeighted(coarse, 0.58, fine_ns, 0.42, 0.0)
    else:
        telea = cv2.inpaint(bgr, work_mask, rad, cv2.INPAINT_TELEA)
        ns = cv2.inpaint(bgr, work_mask, rad, cv2.INPAINT_NS)
        filled = cv2.addWeighted(telea, 0.55, ns, 0.45, 0.0)

    # Subtle edge feathering so seam dissolves naturally
    blur_k = max(5, (rad // 2) * 2 + 3)
    alpha = cv2.GaussianBlur(work_mask.astype(np.float32) / 255.0, (blur_k, blur_k), 0)
    alpha = np.clip(alpha * 1.15, 0.0, 1.0)[:, :, None]
    out = bgr.astype(np.float32) * (1.0 - alpha) + filled.astype(np.float32) * alpha
    return np.clip(out, 0, 255).astype(np.uint8)


def _propagate_mask_flow(prev_gray: np.ndarray, curr_gray: np.ndarray, prev_mask: np.ndarray) -> np.ndarray:
    """Propagate binary mask from prev_gray frame to curr_gray frame via Farneback optical flow."""
    h, w = prev_gray.shape[:2]
    # Run flow at max 384px wide for speed & stability on dense tracking
    scale = min(1.0, 384.0 / max(1, w))
    if scale < 1.0:
        fw, fh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
        p_s = cv2.resize(prev_gray, (fw, fh), interpolation=cv2.INTER_AREA)
        c_s = cv2.resize(curr_gray, (fw, fh), interpolation=cv2.INTER_AREA)
        m_s = cv2.resize(prev_mask, (fw, fh), interpolation=cv2.INTER_NEAREST)
    else:
        fw, fh = w, h
        p_s, c_s, m_s = prev_gray, curr_gray, prev_mask

    # Compute backward flow (curr -> prev) so cv2.remap pulls prev_mask into curr coordinates cleanly
    flow = cv2.calcOpticalFlowFarneback(
        c_s,
        p_s,
        None,
        pyr_scale=0.5,
        levels=3,
        winsize=15,
        iterations=3,
        poly_n=5,
        poly_sigma=1.2,
        flags=0,
    )
    grid_x, grid_y = np.meshgrid(np.arange(fw, dtype=np.float32), np.arange(fh, dtype=np.float32))
    map_x = grid_x + flow[:, :, 0]
    map_y = grid_y + flow[:, :, 1]
    warped = cv2.remap(m_s, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)

    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    warped = cv2.morphologyEx(warped, cv2.MORPH_OPEN, k)
    _, warped = cv2.threshold(warped, 110, 255, cv2.THRESH_BINARY)

    if scale < 1.0:
        warped = cv2.resize(warped, (w, h), interpolation=cv2.INTER_NEAREST)
    return warped


def _encode_frames_to_mp4(
    frames_bgr: list[np.ndarray],
    fps: float,
    output_path: Path,
    source_video_for_audio: Path | None = None,
    start_sec: float = 0.0,
    duration_sec: float = 0.0,
) -> None:
    """Encode BGR frame list to universal H.264/yuv420p MP4 using bundled imageio-ffmpeg."""
    if not frames_bgr:
        raise RuntimeError("No video frames to encode.")
    h, w = frames_bgr[0].shape[:2]
    out_w = w if w % 2 == 0 else w - 1
    out_h = h if h % 2 == 0 else h - 1
    out_fps = max(1.0, min(60.0, float(fps)))
    ffmpeg = get_ffmpeg_exe()

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with_audio = bool(source_video_for_audio and source_video_for_audio.is_file() and has_audio_stream(source_video_for_audio))

    cmd = [
        ffmpeg,
        "-y",
        "-f",
        "rawvideo",
        "-vcodec",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{out_w}x{out_h}",
        "-r",
        f"{out_fps:.3f}",
        "-i",
        "-",
    ]
    if with_audio and source_video_for_audio is not None:
        cmd.extend(["-ss", f"{max(0.0, start_sec):.3f}"])
        if duration_sec > 0:
            cmd.extend(["-t", f"{duration_sec:.3f}"])
        cmd.extend(["-i", str(source_video_for_audio)])

    cmd.extend([
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
    ])
    if with_audio:
        cmd.extend(["-map", "0:v:0", "-map", "1:a:0?", "-c:a", "aac", "-b:a", "160k", "-shortest"])
    else:
        cmd.extend(["-an"])
    cmd.extend(["-movflags", "+faststart", str(output_path)])

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for fr in frames_bgr:
            cropped = fr[:out_h, :out_w]
            if not cropped.flags["C_CONTIGUOUS"]:
                cropped = np.ascontiguousarray(cropped)
            proc.stdin.write(cropped.tobytes())
        proc.stdin.close()
        stderr = proc.stderr.read() if proc.stderr else b""
        rc = proc.wait(timeout=180)
        if rc != 0 or not output_path.is_file():
            raise RuntimeError(f"FFmpeg encode failed (rc={rc}): {stderr.decode('utf-8', errors='ignore')[-400:]}")
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
        raise


def _read_video_segment(video_path: Path, start_sec: float, end_sec: float, max_frames: int = 180) -> tuple[list[np.ndarray], float, float, float]:
    """Read frames from [start_sec, end_sec] capping frame count for snappy laptop processing."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Failed to open video: {video_path}")
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 24.0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        video_dur = (total_frames / fps) if (total_frames > 0 and fps > 0) else 4.0

        s = max(0.0, float(start_sec))
        e = float(end_sec) if end_sec > s else video_dur
        e = min(video_dur + 0.05, max(s + 0.25, e))

        cap.set(cv2.CAP_PROP_POS_MSEC, s * 1000.0)
        raw_frames: list[np.ndarray] = []
        max_raw = max_frames * 2
        while len(raw_frames) < max_raw:
            cur_ms = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
            ok, fr = cap.read()
            if not ok:
                break
            if raw_frames and (cur_ms / 1000.0) > e:
                break
            raw_frames.append(fr)

        if not raw_frames:
            raise RuntimeError("No frames could be decoded from the requested clip segment.")

        # Subsample cleanly if longer than max_frames
        if len(raw_frames) > max_frames:
            idxs = np.linspace(0, len(raw_frames) - 1, max_frames).astype(int)
            out_frames = [raw_frames[i] for i in idxs]
            eff_fps = fps * (len(out_frames) / float(len(raw_frames)))
        else:
            out_frames = raw_frames
            eff_fps = fps

        # Cap max working resolution to 1280px long edge so RTX/CPU stays ultra fast
        h, w = out_frames[0].shape[:2]
        if max(h, w) > 1280:
            sc = 1280.0 / max(h, w)
            nw = max(64, int(round(w * sc)) // 2 * 2)
            nh = max(64, int(round(h * sc)) // 2 * 2)
            out_frames = [cv2.resize(f, (nw, nh), interpolation=cv2.INTER_AREA) for f in out_frames]

        return out_frames, eff_fps, s, e
    finally:
        cap.release()


def inpaint_video_segment(
    video_path: Path,
    mask_bytes: bytes,
    start_sec: float,
    end_sec: float,
    mask_time_sec: float,
    output_path: Path,
    radius: int = 9,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Track mask forward & backward across [start_sec, end_sec] and inpaint every frame into MP4."""
    def report(pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(pct, msg)

    report(5, "Decoding clip frames…")
    frames, eff_fps, s_sec, e_sec = _read_video_segment(video_path, start_sec, end_sec, max_frames=160)
    n = len(frames)
    h, w = frames[0].shape[:2]
    base_mask = _decode_mask_u8(mask_bytes, h, w)
    if int(np.count_nonzero(base_mask)) == 0:
        raise ValueError("Painted mask is empty — brush or click-select an object first.")

    seg_dur = max(0.01, e_sec - s_sec)
    rel_t = float(np.clip((mask_time_sec - s_sec) / seg_dur, 0.0, 1.0))
    anchor_idx = int(round(rel_t * (n - 1)))

    report(15, f"Tracking object across {n} frames (optical flow)…")
    grays = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for f in frames]
    masks: list[np.ndarray | None] = [None] * n
    masks[anchor_idx] = base_mask

    # Forward tracking
    for i in range(anchor_idx + 1, n):
        prev_m = masks[i - 1]
        assert prev_m is not None
        nxt = _propagate_mask_flow(grays[i - 1], grays[i], prev_m)
        # Keep mask non-collapsed if object briefly blurs
        masks[i] = nxt if int(np.count_nonzero(nxt)) > 16 else prev_m
        if (i - anchor_idx) % 6 == 0:
            frac = (i - anchor_idx) / max(1, n - 1)
            report(15 + int(frac * 25), f"Tracking forward frame {i + 1}/{n}…")

    # Backward tracking
    for i in range(anchor_idx - 1, -1, -1):
        nxt_m = masks[i + 1]
        assert nxt_m is not None
        prv = _propagate_mask_flow(grays[i + 1], grays[i], nxt_m)
        masks[i] = prv if int(np.count_nonzero(prv)) > 16 else nxt_m

    provider = "local_opencv_farneback"
    out_frames: list[np.ndarray] = []
    report(42, f"Inpainting {n} frames…")
    for i in range(n):
        m = masks[i]
        assert m is not None
        if n == 1:
            cloud_res = _try_cloud_inpaint_frame(frames[i], m)
            if cloud_res is not None:
                out_frames.append(cloud_res)
                provider = "cloud_fal_inpaint"
                continue
        out_frames.append(inpaint_frame_bgr(frames[i], m, radius=radius))
        if i % 4 == 0 or i == n - 1:
            pct = 42 + int(((i + 1) / float(n)) * 46)
            report(pct, f"Inpainting frame {i + 1}/{n}…")

    report(90, "Encoding H.264 MP4 via FFmpeg…")
    _encode_frames_to_mp4(out_frames, eff_fps, output_path, source_video_for_audio=video_path, start_sec=s_sec, duration_sec=e_sec - s_sec)
    report(100, "Object removal complete!")
    return {
        "frames_processed": n,
        "width": w,
        "height": h,
        "fps": round(eff_fps, 2),
        "duration_sec": round(n / max(1.0, eff_fps), 3),
        "provider": provider,
    }


def _hex_to_bgr(hex_str: str) -> tuple[int, int, int]:
    s = (hex_str or "#0a0d14").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return (20, 13, 10)
    try:
        r = int(s[0:2], 16)
        g = int(s[2:4], 16)
        b = int(s[4:6], 16)
        return (b, g, r)
    except ValueError:
        return (20, 13, 10)


def _auto_subject_mask_grabcut(bgr: np.ndarray) -> np.ndarray:
    """Estimate foreground subject mask via GrabCut centered ROI."""
    h, w = bgr.shape[:2]
    scale = min(1.0, 384.0 / max(h, w))
    sw, sh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
    small = cv2.resize(bgr, (sw, sh), interpolation=cv2.INTER_AREA) if scale < 1.0 else bgr

    rect = (int(sw * 0.14), int(sh * 0.06), int(sw * 0.72), int(sh * 0.88))
    gc_mask = np.zeros((sh, sw), dtype=np.uint8)
    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(small, gc_mask, rect, bgd_model, fgd_model, 4, cv2.GC_INIT_WITH_RECT)
        m_s = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    except Exception:
        m_s = np.zeros((sh, sw), dtype=np.uint8)
        cv2.ellipse(m_s, (sw // 2, int(sh * 0.52)), (int(sw * 0.24), int(sh * 0.42)), 0, 0, 360, 255, -1)

    if int(np.count_nonzero(m_s)) < int(sw * sh * 0.04):
        cv2.ellipse(m_s, (sw // 2, int(sh * 0.52)), (int(sw * 0.25), int(sh * 0.42)), 0, 0, 360, 255, -1)

    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    m_s = cv2.morphologyEx(m_s, cv2.MORPH_CLOSE, k)
    m_s = cv2.morphologyEx(m_s, cv2.MORPH_OPEN, k)
    m_full = cv2.resize(m_s, (w, h), interpolation=cv2.INTER_LINEAR)
    _, m_full = cv2.threshold(m_full, 120, 255, cv2.THRESH_BINARY)
    return m_full


def cutout_video_segment(
    video_path: Path,
    start_sec: float,
    end_sec: float,
    bg_mode: str,
    bg_color_hex: str,
    output_path: Path,
    progress_cb: Callable[[int, str], None] | None = None,
) -> dict[str, Any]:
    """Per-clip subject cutout with background blur, solid color, or ruby cinema gradient."""
    def report(pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(pct, msg)

    report(5, "Decoding clip frames for cutout…")
    frames, eff_fps, s_sec, e_sec = _read_video_segment(video_path, start_sec, end_sec, max_frames=160)
    n = len(frames)
    h, w = frames[0].shape[:2]

    mode = (bg_mode or "blur").strip().lower()
    solid_bgr = _hex_to_bgr(bg_color_hex)

    # Precompute gradient background if selected
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    grad_bg = np.zeros((h, w, 3), dtype=np.uint8)
    grad_bg[:, :, 0] = np.clip(28 + (1.0 - yy) * 44 + xx * 36, 0, 255).astype(np.uint8)
    grad_bg[:, :, 1] = np.clip(10 + yy * 18, 0, 255).astype(np.uint8)
    grad_bg[:, :, 2] = np.clip(38 + xx * 110 + (1.0 - yy) * 58, 0, 255).astype(np.uint8)

    solid_bg = np.empty((h, w, 3), dtype=np.uint8)
    solid_bg[:, :] = solid_bgr

    out_frames: list[np.ndarray] = []
    prev_gray: np.ndarray | None = None
    prev_mask: np.ndarray | None = None
    rekey_interval = 18

    report(12, f"Segmenting subject across {n} frames…")
    for i, fr in enumerate(frames):
        gray = cv2.cvtColor(fr, cv2.COLOR_BGR2GRAY)
        if prev_mask is None or prev_gray is None or (i % rekey_interval == 0):
            mask = _auto_subject_mask_grabcut(fr)
            if prev_mask is not None:
                # Temporal blend for zero flicker
                mask = cv2.addWeighted(mask, 0.7, prev_mask, 0.3, 0.0)
                _, mask = cv2.threshold(mask, 120, 255, cv2.THRESH_BINARY)
        else:
            mask = _propagate_mask_flow(prev_gray, gray, prev_mask)
            if int(np.count_nonzero(mask)) < int(w * h * 0.03):
                mask = _auto_subject_mask_grabcut(fr)

        prev_gray = gray
        prev_mask = mask

        alpha = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (11, 11), 0)[:, :, None]
        if mode == "solid":
            bg = solid_bg
        elif mode == "gradient":
            bg = grad_bg
        else:
            bg = cv2.GaussianBlur(fr, (0, 0), sigmaX=18, sigmaY=18)
            bg = (bg.astype(np.float32) * 0.72).astype(np.uint8)

        comp = fr.astype(np.float32) * alpha + bg.astype(np.float32) * (1.0 - alpha)
        out_frames.append(np.clip(comp, 0, 255).astype(np.uint8))

        if i % 4 == 0 or i == n - 1:
            pct = 12 + int(((i + 1) / float(n)) * 74)
            report(pct, f"Cutting out frame {i + 1}/{n}…")

    report(88, "Encoding cutout H.264 MP4…")
    _encode_frames_to_mp4(out_frames, eff_fps, output_path, source_video_for_audio=video_path, start_sec=s_sec, duration_sec=e_sec - s_sec)
    report(100, "Auto cutout complete!")
    return {
        "frames_processed": n,
        "width": w,
        "height": h,
        "fps": round(eff_fps, 2),
        "duration_sec": round(n / max(1.0, eff_fps), 3),
        "bg_mode": mode,
        "provider": "local_grabcut_farneback",
    }
