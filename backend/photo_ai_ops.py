"""Photo Studio Pro AI Operations: Remove/Replace BG, Upscale 2x/4x & Outpaint (AI Expand)."""

from __future__ import annotations

import base64
import json
import os
import urllib.error
import urllib.request
from typing import Any

import cv2
import numpy as np


def _decode_bgr(raw_bytes: bytes) -> np.ndarray:
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Unable to decode image.")
    return img


def _encode_data_url(img: np.ndarray, fmt: str = "jpg", quality: int = 94) -> tuple[str, bytes, str]:
    f = (fmt or "jpg").strip().lower()
    if f == "png":
        ok, buf = cv2.imencode(".png", img)
        mime = "image/png"
    elif f == "webp":
        ok, buf = cv2.imencode(".webp", img, [int(cv2.IMWRITE_WEBP_QUALITY), max(70, min(100, quality))])
        mime = "image/webp"
    else:
        ok, buf = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), max(70, min(100, quality))])
        mime = "image/jpeg"
    if not ok:
        raise RuntimeError(f"Failed to encode {f}")
    raw = buf.tobytes()
    return f"data:{mime};base64," + base64.b64encode(raw).decode("ascii"), raw, mime


def _hex_to_bgr(hex_str: str) -> tuple[int, int, int]:
    s = (hex_str or "#0b0d14").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (20, 13, 11)
    try:
        return (int(s[4:6], 16), int(s[2:4], 16), int(s[0:2], 16))
    except ValueError:
        return (20, 13, 11)


def _segment_subject_alpha(bgr: np.ndarray) -> np.ndarray:
    """GrabCut subject segmentation with feathered alpha matte (0..255 uint8)."""
    h, w = bgr.shape[:2]
    scale = min(1.0, 512.0 / max(h, w))
    sw, sh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
    small = cv2.resize(bgr, (sw, sh), interpolation=cv2.INTER_AREA) if scale < 1.0 else bgr

    rect = (int(sw * 0.10), int(sh * 0.05), int(sw * 0.80), int(sh * 0.90))
    gc_mask = np.zeros((sh, sw), dtype=np.uint8)
    bgd_model = np.zeros((1, 65), np.float64)
    fgd_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(small, gc_mask, rect, bgd_model, fgd_model, 5, cv2.GC_INIT_WITH_RECT)
        m_s = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    except Exception:
        m_s = np.zeros((sh, sw), dtype=np.uint8)
        cv2.ellipse(m_s, (sw // 2, int(sh * 0.52)), (int(sw * 0.30), int(sh * 0.43)), 0, 0, 360, 255, -1)

    if int(np.count_nonzero(m_s)) < int(sw * sh * 0.04):
        cv2.ellipse(m_s, (sw // 2, int(sh * 0.52)), (int(sw * 0.30), int(sh * 0.43)), 0, 0, 360, 255, -1)

    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    m_s = cv2.morphologyEx(m_s, cv2.MORPH_CLOSE, k)
    m_s = cv2.morphologyEx(m_s, cv2.MORPH_OPEN, k)
    m_full = cv2.resize(m_s, (w, h), interpolation=cv2.INTER_LINEAR)
    m_full = cv2.GaussianBlur(m_full, (9, 9), 0)
    return m_full


def remove_or_replace_bg(
    img_bytes: bytes,
    bg_mode: str = "transparent",
    bg_color: str = "#0e0b16",
    bg_image_bytes: bytes | None = None,
) -> dict[str, Any]:
    bgr = _decode_bgr(img_bytes)
    h, w = bgr.shape[:2]
    alpha_u8 = _segment_subject_alpha(bgr)
    mode = (bg_mode or "transparent").strip().lower()

    if mode == "transparent":
        bgra = cv2.cvtColor(bgr, cv2.COLOR_BGR2BGRA)
        bgra[:, :, 3] = alpha_u8
        data_url, _, mime = _encode_data_url(bgra, fmt="png")
        return {
            "ok": True,
            "result_image": data_url,
            "mime_type": mime,
            "width": w,
            "height": h,
            "bg_mode": mode,
            "provider": "local_grabcut",
        }

    alpha = (alpha_u8.astype(np.float32) / 255.0)[:, :, None]
    if mode == "custom" and bg_image_bytes:
        bg_raw = _decode_bgr(bg_image_bytes)
        bg = cv2.resize(bg_raw, (w, h), interpolation=cv2.INTER_CUBIC)
    elif mode == "solid":
        bg = np.empty_like(bgr)
        bg[:, :] = _hex_to_bgr(bg_color)
    elif mode == "gradient":
        yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
        xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
        bg = np.zeros_like(bgr)
        bg[:, :, 0] = np.clip(28 + (1.0 - yy) * 52 + xx * 44, 0, 255).astype(np.uint8)
        bg[:, :, 1] = np.clip(10 + yy * 22, 0, 255).astype(np.uint8)
        bg[:, :, 2] = np.clip(40 + xx * 120 + (1.0 - yy) * 70, 0, 255).astype(np.uint8)
    else:
        bg = cv2.GaussianBlur(bgr, (0, 0), sigmaX=24, sigmaY=24)
        bg = np.clip(bg.astype(np.float32) * 0.78, 0, 255).astype(np.uint8)

    comp = np.clip(bgr.astype(np.float32) * alpha + bg.astype(np.float32) * (1.0 - alpha), 0, 255).astype(np.uint8)
    data_url, _, mime = _encode_data_url(comp, fmt="jpg", quality=94)
    return {
        "ok": True,
        "result_image": data_url,
        "mime_type": mime,
        "width": w,
        "height": h,
        "bg_mode": mode,
        "provider": "local_grabcut",
    }


def _try_fal_upscale(img_bytes: bytes, scale: int) -> np.ndarray | None:
    fal_key = os.environ.get("FAL_KEY", "").strip()
    mode = os.environ.get("AI_PROVIDER_MODE", "auto").strip().lower()
    if not fal_key or mode == "local":
        return None
    img_b64 = "data:image/jpeg;base64," + base64.b64encode(img_bytes).decode("ascii")
    req = urllib.request.Request(
        "https://fal.run/fal-ai/clarity-upscaler",
        data=json.dumps({"image_url": img_b64, "upscale_factor": float(scale)}).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Key {fal_key}", "User-Agent": "LuminaStudio/3.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=35) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            url = data.get("image", {}).get("url")
            if url:
                dl = urllib.request.Request(url, headers={"User-Agent": "LuminaStudio/3.0"})
                with urllib.request.urlopen(dl, timeout=25) as dr:
                    return _decode_bgr(dr.read())
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, json.JSONDecodeError):
        return None
    return None


def upscale_image(img_bytes: bytes, scale: int = 2) -> dict[str, Any]:
    s = 4 if int(scale) >= 4 else 2
    cloud = _try_fal_upscale(img_bytes, s)
    provider = "fal_clarity_upscaler"
    if cloud is not None:
        out = cloud
    else:
        provider = "local_lanczos_clahe_unsharp"
        bgr = _decode_bgr(img_bytes)
        h, w = bgr.shape[:2]
        max_edge = 4096
        target_w = int(round(w * s))
        target_h = int(round(h * s))
        if max(target_w, target_h) > max_edge:
            ds = max_edge / float(max(target_w, target_h))
            target_w = max(64, int(round(target_w * ds)))
            target_h = max(64, int(round(target_h * ds)))

        up = cv2.resize(bgr, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)
        # Edge-preserving denoise + LAB micro-contrast + dual-radius unsharp mask
        smooth = cv2.bilateralFilter(up, 5, 22, 22)
        lab = cv2.cvtColor(smooth, cv2.COLOR_BGR2LAB)
        l, a, b = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=1.35, tileGridSize=(8, 8))
        l2 = clahe.apply(l)
        merged = cv2.cvtColor(cv2.merge((cv2.addWeighted(l, 0.72, l2, 0.28, 0.0), a, b)), cv2.COLOR_LAB2BGR)
        blur_f = cv2.GaussianBlur(merged, (0, 0), sigmaX=1.15)
        out = cv2.addWeighted(merged, 1.52, blur_f, -0.52, 0.0)

    oh, ow = out.shape[:2]
    data_url, _, mime = _encode_data_url(out, fmt="jpg", quality=95)
    return {
        "ok": True,
        "result_image": data_url,
        "mime_type": mime,
        "width": ow,
        "height": oh,
        "scale": s,
        "provider": provider,
    }


def outpaint_image(img_bytes: bytes, target_aspect: str = "9:16") -> dict[str, Any]:
    """Expand canvas outward (e.g., landscape -> vertical 9:16 for AI Video) seamlessly."""
    bgr = _decode_bgr(img_bytes)
    h, w = bgr.shape[:2]
    ratio_map = {
        "9:16": 9.0 / 16.0,
        "16:9": 16.0 / 9.0,
        "1:1": 1.0,
        "4:5": 4.0 / 5.0,
        "3:4": 3.0 / 4.0,
    }
    target_r = ratio_map.get(str(target_aspect).strip(), 9.0 / 16.0)
    cur_r = w / float(max(1, h))

    if abs(cur_r - target_r) < 0.03:
        data_url, _, mime = _encode_data_url(bgr, fmt="jpg", quality=94)
        return {"ok": True, "result_image": data_url, "mime_type": mime, "width": w, "height": h, "aspect": target_aspect, "provider": "local_noop"}

    if cur_r > target_r:
        # Need taller canvas (top + bottom expansion)
        new_w = w
        new_h = int(round(w / target_r))
    else:
        # Need wider canvas (left + right expansion)
        new_h = h
        new_w = int(round(h * target_r))

    # Cap max working side for fast local outpaint
    max_side = 1920
    if max(new_w, new_h) > max_side:
        sc = max_side / float(max(new_w, new_h))
        new_w = max(64, int(round(new_w * sc)) // 2 * 2)
        new_h = max(64, int(round(new_h * sc)) // 2 * 2)
        fit_sc = min(new_w / float(w), new_h / float(h))
        w = max(32, int(round(w * fit_sc)))
        h = max(32, int(round(h * fit_sc)))
        bgr = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA)

    pad_left = (new_w - w) // 2
    pad_right = new_w - w - pad_left
    pad_top = (new_h - h) // 2
    pad_bottom = new_h - h - pad_top

    # Reflect-extended seamless canvas blended with heavily diffused ambient edge backdrop
    reflected = cv2.copyMakeBorder(bgr, pad_top, pad_bottom, pad_left, pad_right, cv2.BORDER_REFLECT_101)
    blurred_bg = cv2.GaussianBlur(reflected, (0, 0), sigmaX=34, sigmaY=34)

    # Mask: 0 = original photo core, 255 = newly expanded border
    mask = np.full((new_h, new_w), 255, dtype=np.uint8)
    mask[pad_top : pad_top + h, pad_left : pad_left + w] = 0

    # Soft feathered transition across the seam
    alpha = cv2.GaussianBlur(mask.astype(np.float32) / 255.0, (41, 41), 0)[:, :, None]
    out_f = reflected.astype(np.float32) * (1.0 - alpha) + blurred_bg.astype(np.float32) * alpha
    # Preserve crisp center photo 100%
    out_f[pad_top : pad_top + h, pad_left : pad_left + w] = bgr.astype(np.float32)
    out = np.clip(out_f, 0, 255).astype(np.uint8)

    data_url, _, mime = _encode_data_url(out, fmt="jpg", quality=94)
    return {
        "ok": True,
        "result_image": data_url,
        "mime_type": mime,
        "width": new_w,
        "height": new_h,
        "aspect": target_aspect,
        "provider": "local_reflect_ambient_expand",
    }
