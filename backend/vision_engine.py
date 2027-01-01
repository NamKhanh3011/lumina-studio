"""Pure OpenCV + NumPy + PIL Computer Vision engine for Lumina3D."""

from __future__ import annotations

import base64
import io
from typing import Any, Dict, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps


def _clamp(val: float, lo: float, hi: float) -> float:
    return float(max(lo, min(hi, val)))


ASPECT_RATIOS: Dict[str, float] = {
    "ig_post_4x5": 4.0 / 5.0,
    "ig_square_1x1": 1.0,
    "ig_reels_9x16": 9.0 / 16.0,
    "9:16": 9.0 / 16.0,
    "fb_post_191": 1200.0 / 630.0,
    "fb_cover": 1640.0 / 624.0,
    "yt_16x9": 16.0 / 9.0,
    "16:9": 16.0 / 9.0,
    "cinema_239": 2.39,
    "2.39:1": 2.39,
}


def scan_ocr_zones(image_bytes: bytes) -> Dict[str, Any]:
    """Detect high-detail / OCR text regions, sharpness score, and exact source MP."""
    img_bgr = decode_image(image_bytes)
    orig_h, orig_w = img_bgr.shape[:2]
    megapixels = round((orig_w * orig_h) / 1_000_000.0, 2)

    work = _resize_max_side(img_bgr, 960)
    h, w = work.shape[:2]
    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    avg_luma = int(round(float(np.mean(gray))))

    lap = cv2.Laplacian(gray, cv2.CV_64F)
    lap_var = float(lap.var())
    sharpness_score = int(min(100, round(np.sqrt(max(lap_var, 0.0)) / 36.0 * 100.0)))

    # Morphological gradient + horizontal close finds crisp text lines & high-detail zones
    kernel_grad = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    grad = cv2.morphologyEx(gray, cv2.MORPH_GRADIENT, kernel_grad)
    _, thresh = cv2.threshold(grad, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    kernel_close = cv2.getStructuringElement(cv2.MORPH_RECT, (max(9, w // 48), max(3, h // 120)))
    connected = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, kernel_close)

    contours, _ = cv2.findContours(connected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates = []
    min_area = (w * h) * 0.0012
    max_area = (w * h) * 0.45
    for cnt in contours:
        x, y, bw, bh = cv2.boundingRect(cnt)
        area = bw * bh
        if area < min_area or area > max_area:
            continue
        roi_lap = cv2.Laplacian(gray[y : y + bh, x : x + bw], cv2.CV_64F).var()
        density = float(np.mean(thresh[y : y + bh, x : x + bw])) / 255.0
        if density < 0.08:
            continue
        score = roi_lap * (0.4 + density)
        candidates.append((score, x, y, bw, bh, roi_lap))

    candidates.sort(key=lambda item: item[0], reverse=True)
    zones = []
    for idx, (_, x, y, bw, bh, roi_lap) in enumerate(candidates[:12]):
        z_sharp = int(min(100, round(np.sqrt(max(roi_lap, 0.0)) / 38.0 * 100.0)))
        zones.append(
            {
                "x": round(x / float(w), 3),
                "y": round(y / float(h), 3),
                "w": round(bw / float(w), 3),
                "h": round(bh / float(h), 3),
                "sharpness": z_sharp,
                "label": f"Z{idx + 1}",
            }
        )

    return {
        "ok": True,
        "width": int(orig_w),
        "height": int(orig_h),
        "megapixels": megapixels,
        "avg_luma": avg_luma,
        "sharpness_score": sharpness_score,
        "zones": zones,
        "engine": "opencv",
    }


def apply_ocr_crisp(img_bgr: np.ndarray, strength: float = 0.0) -> np.ndarray:
    """Multi-scale edge-preserving luminance sharpening & micro-contrast for text/detail."""
    strength = _clamp(strength, 0.0, 1.0)
    if strength <= 0.01:
        return img_bgr
    ycrcb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    y_u8 = ycrcb[:, :, 0]
    clahe = cv2.createCLAHE(clipLimit=1.4 + 1.8 * strength, tileGridSize=(8, 8))
    y_cl = clahe.apply(y_u8).astype(np.float32)
    y_f = y_u8.astype(np.float32)
    y_mix = y_f * (1.0 - 0.35 * strength) + y_cl * (0.35 * strength)

    fine_blur = cv2.GaussianBlur(y_mix, (0, 0), sigmaX=0.9)
    med_blur = cv2.GaussianBlur(y_mix, (0, 0), sigmaX=2.1)
    y_sharp = y_mix + (0.65 * strength) * (y_mix - fine_blur) + (0.45 * strength) * (y_mix - med_blur)
    ycrcb[:, :, 0] = np.clip(y_sharp, 0, 255).astype(np.uint8)
    return cv2.cvtColor(ycrcb, cv2.COLOR_YCrCb2BGR)


def _center_crop_aspect(img_bgr: np.ndarray, aspect_id: str) -> np.ndarray:
    target = ASPECT_RATIOS.get(str(aspect_id or "").strip().lower())
    if not target:
        return img_bgr
    h, w = img_bgr.shape[:2]
    cur = w / float(max(1, h))
    if abs(cur - target) < 0.015:
        return img_bgr
    if cur > target:
        new_w = max(16, int(round(h * target)))
        x0 = (w - new_w) // 2
        return img_bgr[:, x0 : x0 + new_w]
    new_h = max(16, int(round(w / target)))
    y0 = (h - new_h) // 2
    return img_bgr[y0 : y0 + new_h, :]


def _make_even(v: float, min_val: int = 64, max_val: int = 6400) -> int:
    iv = max(min_val, min(max_val, int(round(v))))
    return iv if iv % 2 == 0 else max(min_val, iv - 1)


def _resize_to_target(
    img_bgr: np.ndarray,
    target_mp: float = 0.0,
    custom_w: int = 0,
    custom_h: int = 0,
    default_max_side: int = 1920,
    hard_max_side: int = 2560,
    max_mp: float = 4.0,
    preserve_upscale: bool = False,
) -> np.ndarray:
    h, w = img_bgr.shape[:2]
    ratio = w / float(max(1, h))
    out_w, out_h = w, h

    if custom_w >= 64 and custom_h >= 64:
        out_w, out_h = float(custom_w), float(custom_h)
    elif target_mp > 0.05:
        mp = min(max_mp, max(0.1, float(target_mp)))
        pixels = mp * 1_000_000.0
        out_h = float(np.sqrt(pixels / ratio))
        out_w = out_h * ratio
    elif preserve_upscale:
        if w >= h:
            out_w = float(default_max_side)
            out_h = h * (default_max_side / float(w))
        else:
            out_h = float(default_max_side)
            out_w = w * (default_max_side / float(h))
    else:
        longest = max(w, h)
        if longest > default_max_side:
            s = default_max_side / float(longest)
            out_w, out_h = w * s, h * s

    if max(out_w, out_h) > hard_max_side:
        s = hard_max_side / float(max(out_w, out_h))
        out_w *= s
        out_h *= s

    tw = _make_even(out_w, 64, hard_max_side)
    th = _make_even(out_h, 64, hard_max_side)
    if tw == w and th == h:
        return img_bgr
    interp = cv2.INTER_AREA if (tw * th < w * h) else cv2.INTER_LANCZOS4
    return cv2.resize(img_bgr, (tw, th), interpolation=interp)


def _apply_social_frame(img_bgr: np.ndarray, frame_style: str) -> np.ndarray:
    style = str(frame_style or "none").strip().lower()
    if style == "ig_minimal":
        p = max(10, int(round(min(img_bgr.shape[:2]) * 0.04)))
        return cv2.copyMakeBorder(img_bgr, p, p, p, p, cv2.BORDER_CONSTANT, value=(250, 250, 250))
    if style == "polaroid":
        p = max(14, int(round(min(img_bgr.shape[:2]) * 0.045)))
        pb = int(round(p * 3.1))
        return cv2.copyMakeBorder(img_bgr, p, pb, p, p, cv2.BORDER_CONSTANT, value=(243, 247, 248))
    if style == "cinema_bar":
        p = max(16, int(round(img_bgr.shape[0] * 0.095)))
        return cv2.copyMakeBorder(img_bgr, p, p, 0, 0, cv2.BORDER_CONSTANT, value=(8, 6, 5))
    return img_bgr


def _encode_image_format(img_bgr: np.ndarray, out_format: str = "jpg", quality: int = 95) -> Tuple[bytes, str, str]:
    fmt = str(out_format or "jpg").strip().lower()
    q = int(_clamp(float(quality), 70.0, 100.0))

    if fmt == "png":
        ok, buf = cv2.imencode(".png", img_bgr, [cv2.IMWRITE_PNG_COMPRESSION, 5])
        if ok:
            return buf.tobytes(), "image/png", "png"
        pil = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))
        bio = io.BytesIO()
        pil.save(bio, format="PNG")
        return bio.getvalue(), "image/png", "png"

    if fmt == "webp":
        try:
            ok, buf = cv2.imencode(".webp", img_bgr, [cv2.IMWRITE_WEBP_QUALITY, q])
            if ok:
                return buf.tobytes(), "image/webp", "webp"
        except Exception:
            pass
        pil = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))
        bio = io.BytesIO()
        pil.save(bio, format="WEBP", quality=q)
        return bio.getvalue(), "image/webp", "webp"

    ok, buf = cv2.imencode(".jpg", img_bgr, [cv2.IMWRITE_JPEG_QUALITY, q])
    if not ok:
        raise RuntimeError("Failed to encode JPEG")
    return buf.tobytes(), "image/jpeg", "jpg"


def _detect_primary_face(img_bgr: np.ndarray) -> Tuple[Tuple[int, int, int, int], bool]:
    """Detect primary face box (x, y, w, h) with alt2 + centered ellipse fallback."""
    h, w = img_bgr.shape[:2]
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    min_sz = max(32, min(h, w) // 12)
    for xml_name in ("haarcascade_frontalface_default.xml", "haarcascade_frontalface_alt2.xml"):
        try:
            cascade = cv2.CascadeClassifier(cv2.data.haarcascades + xml_name)
            if cascade.empty():
                continue
            faces = cascade.detectMultiScale(gray, scaleFactor=1.08, minNeighbors=4, minSize=(min_sz, min_sz))
            if len(faces) > 0:
                best = max(faces, key=lambda b: int(b[2]) * int(b[3]))
                return (int(best[0]), int(best[1]), int(best[2]), int(best[3])), True
        except Exception:
            continue
    # Graceful portrait-center fallback for stylized or side-angle photos
    fw = int(round(w * 0.44))
    fh = int(round(h * 0.48))
    fx = int(round((w - fw) * 0.5))
    fy = int(round(h * 0.16))
    return (fx, fy, fw, fh), False


def _match_lab_color(src_bgr: np.ndarray, dst_bgr: np.ndarray, mask_u8: np.ndarray, strength: float) -> np.ndarray:
    """Transfer lighting & skin-tone mean/std from AI target region to original face patch."""
    strength = _clamp(strength, 0.0, 1.0)
    if strength <= 0.01:
        return src_bgr
    src_lab = cv2.cvtColor(src_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    dst_lab = cv2.cvtColor(dst_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    valid = mask_u8 > 64
    if not np.any(valid):
        return src_bgr
    out_lab = src_lab.copy()
    for ch in range(3):
        s_vals = src_lab[:, :, ch][valid]
        d_vals = dst_lab[:, :, ch][valid]
        s_mean, s_std = float(np.mean(s_vals)), max(float(np.std(s_vals)), 1e-4)
        d_mean, d_std = float(np.mean(d_vals)), max(float(np.std(d_vals)), 1e-4)
        gain = _clamp(d_std / s_std, 0.65, 1.55)
        shifted = (src_lab[:, :, ch] - s_mean) * gain + d_mean
        out_lab[:, :, ch] = src_lab[:, :, ch] * (1.0 - strength) + shifted * strength
    return cv2.cvtColor(np.clip(out_lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)


def restore_face_identity(
    ai_bytes: bytes,
    ref_bytes: bytes,
    blend_strength: float = 0.92,
    color_match: float = 0.85,
    feather: float = 0.35,
    scale: float = 1.0,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
) -> Dict[str, Any]:
    """Composite original face pixels back onto an AI-edited image to eliminate face drift."""
    ai_bgr = decode_image(ai_bytes)
    ref_bgr = decode_image(ref_bytes)
    ah_img, aw_img = ai_bgr.shape[:2]
    rh_img, rw_img = ref_bgr.shape[:2]

    (ax, ay, aw, ah), ai_det = _detect_primary_face(ai_bgr)
    (rx, ry, rw, rh), ref_det = _detect_primary_face(ref_bgr)

    blend_strength = _clamp(blend_strength, 0.0, 1.0)
    color_match = _clamp(color_match, 0.0, 1.0)
    feather = _clamp(feather, 0.05, 0.95)
    scale = _clamp(scale, 0.75, 1.35)
    offset_x = _clamp(offset_x, -0.25, 0.25)
    offset_y = _clamp(offset_y, -0.25, 0.25)

    # Expand box gently to cover eyebrows, jawline & chin naturally
    pad_w = 0.14
    pad_h = 0.18
    def _crop_rect(cx, cy, cw, ch, iw, ih):
        x0 = max(0, int(round(cx - cw * pad_w)))
        y0 = max(0, int(round(cy - ch * pad_h)))
        x1 = min(iw, int(round(cx + cw * (1.0 + pad_w))))
        y1 = min(ih, int(round(cy + ch * (1.0 + pad_h))))
        return x0, y0, max(16, x1 - x0), max(16, y1 - y0)

    # Apply user fine scale/offset on target AI face region
    acx = ax + aw * (0.5 + offset_x)
    acy = ay + ah * (0.5 + offset_y)
    target_w = aw * scale
    target_h = ah * scale
    tx0, ty0, tw, th = _crop_rect(acx - target_w * 0.5, acy - target_h * 0.5, target_w, target_h, aw_img, ah_img)
    sx0, sy0, sw, sh = _crop_rect(rx, ry, rw, rh, rw_img, rh_img)

    ai_patch = ai_bgr[ty0 : ty0 + th, tx0 : tx0 + tw]
    ref_crop = ref_bgr[sy0 : sy0 + sh, sx0 : sx0 + sw]
    ref_patch = cv2.resize(ref_crop, (tw, th), interpolation=cv2.INTER_LANCZOS4)

    # Build smooth elliptical face mask
    mask_u8 = np.zeros((th, tw), dtype=np.uint8)
    center_e = (tw // 2, th // 2)
    axes_e = (max(6, int(round(tw * 0.37))), max(6, int(round(th * 0.42))))
    cv2.ellipse(mask_u8, center_e, axes_e, 0, 0, 360, 255, -1, lineType=cv2.LINE_AA)

    # CIE LAB lighting/tone transfer so skin matches the AI-edited scene
    matched_patch = _match_lab_color(ref_patch, ai_patch, mask_u8, color_match)

    # Soft feathered alpha blend (preserves 100% original eye/nose/lip geometry!)
    sigma = max(2.0, min(tw, th) * (0.04 + 0.14 * feather))
    soft_mask = cv2.GaussianBlur(mask_u8.astype(np.float32) / 255.0, (0, 0), sigmaX=sigma)
    alpha = np.clip(soft_mask * blend_strength, 0.0, 1.0)[..., None]
    direct_blend = (matched_patch.astype(np.float32) * alpha + ai_patch.astype(np.float32) * (1.0 - alpha)).astype(np.uint8)

    result = ai_bgr.copy()
    # Mild Poisson seamlessClone mixed subtly with direct blend for invisible seams without color drift
    try:
        clone_mask = cv2.GaussianBlur(mask_u8, (0, 0), sigmaX=max(1.5, sigma * 0.45))
        _, clone_mask = cv2.threshold(clone_mask, 40, 255, cv2.THRESH_BINARY)
        cx_abs = int(np.clip(tx0 + tw // 2, 1, aw_img - 2))
        cy_abs = int(np.clip(ty0 + th // 2, 1, ah_img - 2))
        poisson = cv2.seamlessClone(matched_patch, ai_bgr, clone_mask, (cx_abs, cy_abs), cv2.NORMAL_CLONE)
        poisson_patch = poisson[ty0 : ty0 + th, tx0 : tx0 + tw]
        mixed_patch = (direct_blend.astype(np.float32) * 0.72 + poisson_patch.astype(np.float32) * 0.28).astype(np.uint8)
        result[ty0 : ty0 + th, tx0 : tx0 + tw] = mixed_patch
    except Exception:
        result[ty0 : ty0 + th, tx0 : tx0 + tw] = direct_blend

    ok, buf = cv2.imencode(".jpg", result, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if not ok:
        raise RuntimeError("Failed to encode face-restored JPEG")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")
    return {
        "ok": True,
        "width": int(aw_img),
        "height": int(ah_img),
        "ai_face_detected": bool(ai_det),
        "ref_face_detected": bool(ref_det),
        "ai_face_box": [int(ax), int(ay), int(aw), int(ah)],
        "ref_face_box": [int(rx), int(ry), int(rw), int(rh)],
        "restored_image": f"data:image/jpeg;base64,{b64}",
    }


def _hex_to_bgr(hex_str: str, default: Tuple[int, int, int] = (30, 25, 24)) -> Tuple[int, int, int]:
    s = str(hex_str or "").strip().lstrip("#")
    if len(s) == 6:
        try:
            r = int(s[0:2], 16)
            g = int(s[2:4], 16)
            b = int(s[4:6], 16)
            return (b, g, r)
        except ValueError:
            pass
    return default


def _encode_result_jpg_url(img_bgr: np.ndarray, quality: int = 94) -> str:
    ok, buf = cv2.imencode(".jpg", img_bgr, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("Failed to encode result JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def apply_beauty_retouch(
    image_bytes: bytes,
    blush: float = 0.55,
    blush_shade: str = "rose",
    lip_tint: float = 0.40,
    skin_smooth: float = 0.50,
    brighten: float = 0.25,
    sharpen: float = 0.35,
) -> Dict[str, Any]:
    """Portrait beauty: bilateral skin smooth (eyes/hair protected), rosy cheek blush, lip tint & glow."""
    img_bgr = decode_image(image_bytes)
    h, w = img_bgr.shape[:2]
    (fx, fy, fw, fh), detected = _detect_primary_face(img_bgr)

    blush = _clamp(blush, 0.0, 1.0)
    lip_tint = _clamp(lip_tint, 0.0, 1.0)
    skin_smooth = _clamp(skin_smooth, 0.0, 1.0)
    brighten = _clamp(brighten, 0.0, 1.0)
    sharpen = _clamp(sharpen, 0.0, 1.0)

    out_f = img_bgr.astype(np.float32)

    # 1) Face oval mask + YCrCb skin mask protecting eyes/hair edges
    ycrcb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    skin_raw = cv2.inRange(ycrcb, np.array([35, 130, 75]), np.array([255, 178, 132])).astype(np.float32) / 255.0

    face_oval = np.zeros((h, w), dtype=np.float32)
    cv2.ellipse(
        face_oval,
        (int(fx + fw * 0.5), int(fy + fh * 0.54)),
        (max(8, int(fw * 0.48)), max(8, int(fh * 0.58))),
        0, 0, 360, 1.0, -1, lineType=cv2.LINE_AA,
    )
    face_oval = cv2.GaussianBlur(face_oval, (0, 0), sigmaX=max(3.0, min(fw, fh) * 0.06))

    # Combine detected skin mask with gentle face oval fallback (handles stylized/dark/cool photos)
    skin_area = float(np.sum(skin_raw * face_oval))
    oval_area = max(1.0, float(np.sum(face_oval)))
    if skin_area / oval_area > 0.14:
        skin_mask = cv2.GaussianBlur(skin_raw, (0, 0), sigmaX=2.5) * face_oval
    else:
        skin_mask = face_oval * 0.72

    # Edge magnitude protection so eyelashes, brows, and hair stay razor sharp
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    edge = np.clip(np.sqrt(gx * gx + gy * gy) * 3.0, 0.0, 1.0)
    smooth_mask = np.clip(skin_mask * (1.0 - edge * 0.85), 0.0, 1.0)

    # 2) Edge-preserving bilateral skin smoothing
    if skin_smooth > 0.02:
        d = 7
        sig_col = 24.0 + 44.0 * skin_smooth
        sig_spc = 18.0 + 26.0 * skin_smooth
        smoothed = cv2.bilateralFilter(img_bgr, d=d, sigmaColor=sig_col, sigmaSpace=sig_spc).astype(np.float32)
        alpha_s = (smooth_mask * (0.78 * skin_smooth))[..., None]
        out_f = out_f * (1.0 - alpha_s) + smoothed * alpha_s

    # 3) Radiant skin brightening
    if brighten > 0.02:
        lift = 1.0 + 0.18 * brighten * smooth_mask[..., None]
        out_f = np.clip(out_f * lift + (9.0 * brighten * smooth_mask[..., None]), 0.0, 255.0)

    # 4) Soft Gaussian rosy cheek blush (BGR shades)
    shade_palettes = {
        "rose": (132.0, 108.0, 236.0),
        "peach": (122.0, 158.0, 244.0),
        "coral": (110.0, 118.0, 248.0),
        "berry": (134.0, 68.0, 198.0),
    }
    if blush > 0.02:
        b_col = np.array(shade_palettes.get(str(blush_shade).lower(), shade_palettes["rose"]), dtype=np.float32)
        blush_mask = np.zeros((h, w), dtype=np.float32)
        rx = max(6, int(round(fw * 0.145)))
        ry = max(5, int(round(fh * 0.095)))
        cy = int(round(fy + fh * 0.58))
        cv2.ellipse(blush_mask, (int(round(fx + fw * 0.25)), cy), (rx, ry), -10, 0, 360, 1.0, -1, lineType=cv2.LINE_AA)
        cv2.ellipse(blush_mask, (int(round(fx + fw * 0.75)), cy), (rx, ry), 10, 0, 360, 1.0, -1, lineType=cv2.LINE_AA)
        blush_mask = cv2.GaussianBlur(blush_mask, (0, 0), sigmaX=max(4.0, fw * 0.085))
        b_alpha = np.clip(blush_mask * (0.36 * blush), 0.0, 0.55)[..., None]
        out_f = out_f * (1.0 - b_alpha) + b_col[None, None, :] * b_alpha

    # 5) Subtle warm-rose lip tint
    if lip_tint > 0.02:
        lip_col = np.array(shade_palettes.get(str(blush_shade).lower(), shade_palettes["rose"]), dtype=np.float32)
        lip_mask = np.zeros((h, w), dtype=np.float32)
        cv2.ellipse(
            lip_mask,
            (int(round(fx + fw * 0.50)), int(round(fy + fh * 0.80))),
            (max(4, int(round(fw * 0.15))), max(3, int(round(fh * 0.06)))),
            0, 0, 360, 1.0, -1, lineType=cv2.LINE_AA,
        )
        lip_mask = cv2.GaussianBlur(lip_mask, (0, 0), sigmaX=max(2.0, fw * 0.028))
        l_alpha = np.clip(lip_mask * (0.42 * lip_tint), 0.0, 0.62)[..., None]
        out_f = out_f * (1.0 - l_alpha) + lip_col[None, None, :] * l_alpha

    out_bgr = np.clip(out_f, 0, 255).astype(np.uint8)
    if sharpen > 0.02:
        out_bgr = apply_ocr_crisp(out_bgr, sharpen * 0.65)

    return {
        "ok": True,
        "width": int(w),
        "height": int(h),
        "face_detected": bool(detected),
        "blush_shade": str(blush_shade).lower(),
        "result_image": _encode_result_jpg_url(out_bgr),
    }


def apply_magic_erase(image_bytes: bytes, mask_bytes: bytes, radius: int = 8) -> Dict[str, Any]:
    """Texture-aware object removal combining Telea + Navier-Stokes inpainting + local grain."""
    img_bgr = decode_image(image_bytes)
    h, w = img_bgr.shape[:2]

    arr = np.frombuffer(mask_bytes, dtype=np.uint8)
    raw_mask = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if raw_mask is None:
        raise ValueError("Invalid mask image")

    if raw_mask.ndim == 3:
        if raw_mask.shape[2] == 4:
            # Prefer alpha channel when transparent canvas mask is sent, else luminance
            gray_m = raw_mask[:, :, 3] if np.std(raw_mask[:, :, 3]) > 2 else cv2.cvtColor(raw_mask[:, :, :3], cv2.COLOR_BGR2GRAY)
        else:
            gray_m = cv2.cvtColor(raw_mask, cv2.COLOR_BGR2GRAY)
    else:
        gray_m = raw_mask

    if gray_m.shape[:2] != (h, w):
        gray_m = cv2.resize(gray_m, (w, h), interpolation=cv2.INTER_NEAREST)

    _, mask_bin = cv2.threshold(gray_m, 30, 255, cv2.THRESH_BINARY)
    erased_pixels = int(np.count_nonzero(mask_bin))
    if erased_pixels == 0:
        return {
            "ok": True,
            "width": int(w),
            "height": int(h),
            "erased_pixels": 0,
            "result_image": _encode_result_jpg_url(img_bgr),
        }

    dilate_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    mask_dil = cv2.dilate(mask_bin, dilate_k, iterations=1)
    rad = int(_clamp(float(radius), 3.0, 20.0))

    telea = cv2.inpaint(img_bgr, mask_dil, rad, cv2.INPAINT_TELEA).astype(np.float32)
    ns = cv2.inpaint(img_bgr, mask_dil, rad, cv2.INPAINT_NS).astype(np.float32)
    blended = telea * 0.62 + ns * 0.38

    # Synthesize subtle local film/sensor grain matching surrounding border ring
    ring_outer = cv2.dilate(mask_dil, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)), iterations=1)
    ring = (ring_outer > 0) & (mask_dil == 0)
    if np.count_nonzero(ring) > 30:
        border_vals = img_bgr[ring].astype(np.float32)
        blur_ref = cv2.GaussianBlur(img_bgr, (5, 5), 0)[ring].astype(np.float32)
        noise_std = float(np.clip(np.std(border_vals - blur_ref), 0.5, 9.0))
        rng = np.random.default_rng(1337)
        grain = rng.normal(0.0, noise_std * 0.65, (h, w, 1)).astype(np.float32)
        blended += grain

    soft = (cv2.GaussianBlur(mask_dil.astype(np.float32) / 255.0, (0, 0), sigmaX=2.2))[..., None]
    out_bgr = np.clip(img_bgr.astype(np.float32) * (1.0 - soft) + blended * soft, 0, 255).astype(np.uint8)
    return {
        "ok": True,
        "width": int(w),
        "height": int(h),
        "erased_pixels": erased_pixels,
        "result_image": _encode_result_jpg_url(out_bgr),
    }


def apply_outfit_change(
    image_bytes: bytes,
    mask_bytes: bytes | None = None,
    outfit_style: str = "black_suit",
    custom_hex: str = "#18191e",
    fabric_finish: str = "matte",
    strength: float = 0.88,
) -> Dict[str, Any]:
    """Garment segmentation & luminance-preserving outfit restyling (face/hair 100% protected)."""
    img_bgr = decode_image(image_bytes)
    h, w = img_bgr.shape[:2]
    (fx, fy, fw, fh), _ = _detect_primary_face(img_bgr)
    strength = _clamp(strength, 0.1, 1.0)

    # Strictly protect face, hair, and head area
    protect_mask = np.zeros((h, w), dtype=np.float32)
    cv2.ellipse(
        protect_mask,
        (int(fx + fw * 0.5), int(fy + fh * 0.48)),
        (max(10, int(fw * 0.68)), max(10, int(fh * 0.72))),
        0, 0, 360, 1.0, -1, lineType=cv2.LINE_AA,
    )
    protect_mask = cv2.GaussianBlur(protect_mask, (0, 0), sigmaX=max(3.0, fw * 0.05))

    garment_mask = None
    if mask_bytes:
        arr = np.frombuffer(mask_bytes, dtype=np.uint8)
        raw_m = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
        if raw_m is not None:
            if raw_m.ndim == 3:
                gm = raw_m[:, :, 3] if (raw_m.shape[2] == 4 and np.std(raw_m[:, :, 3]) > 2) else cv2.cvtColor(raw_m[:, :, :3], cv2.COLOR_BGR2GRAY)
            else:
                gm = raw_m
            if gm.shape[:2] != (h, w):
                gm = cv2.resize(gm, (w, h), interpolation=cv2.INTER_NEAREST)
            if np.count_nonzero(gm > 30) > 50:
                garment_mask = (gm > 30).astype(np.float32)

    if garment_mask is None:
        # Fast downscaled GrabCut on torso region below face
        work = _resize_max_side(img_bgr, 360)
        wh, ww = work.shape[:2]
        sx, sy = ww / float(w), wh / float(h)
        y0 = max(1, min(wh - 12, int(round((fy + fh * 1.06) * sy))))
        x0 = max(1, int(round((fx - fw * 1.05) * sx)))
        x1 = min(ww - 2, int(round((fx + fw * 2.05) * sx)))
        rw = max(16, x1 - x0)
        rh = max(16, (wh - 2) - y0)

        gc_mask = np.zeros((wh, ww), dtype=np.uint8)
        try:
            bg_m = np.zeros((1, 65), np.float64)
            fg_m = np.zeros((1, 65), np.float64)
            cv2.grabCut(work, gc_mask, (x0, y0, rw, rh), bg_m, fg_m, 3, cv2.GC_INIT_WITH_RECT)
            fg_small = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 1.0, 0.0).astype(np.float32)
        except Exception:
            fg_small = np.zeros((wh, ww), dtype=np.float32)

        if float(np.sum(fg_small)) < (wh * ww * 0.025):
            # Clean shoulder-torso trapezoid fallback
            fg_small = np.zeros((wh, ww), dtype=np.float32)
            pts = np.array([
                [max(0, x0 + int(rw * 0.14)), y0],
                [min(ww - 1, x1 - int(rw * 0.14)), y0],
                [min(ww - 1, x1), wh - 1],
                [max(0, x0), wh - 1],
            ], dtype=np.int32)
            cv2.fillConvexPoly(fg_small, pts, 1.0)
        garment_mask = cv2.resize(fg_small, (w, h), interpolation=cv2.INTER_LINEAR)

    # Subtract protected face/head and feather edges
    garment_mask = np.clip(garment_mask * (1.0 - protect_mask), 0.0, 1.0)
    garment_mask = cv2.GaussianBlur(garment_mask, (0, 0), sigmaX=max(2.5, min(w, h) * 0.008))

    # Outfit color palette (BGR)
    styles = {
        "black_suit": (30, 26, 24),
        "crisp_white": (242, 238, 236),
        "crimson_gala": (57, 18, 159),
        "royal_denim": (110, 58, 30),
        "emerald_velvet": (70, 95, 6),
        "custom": _hex_to_bgr(custom_hex),
    }
    style_key = str(outfit_style or "black_suit").lower()
    target_bgr = np.array(styles.get(style_key, styles["black_suit"]), dtype=np.float32) / 255.0

    # Preserve original 3D cloth folds & highlights via luminance-driven tinting
    img_f = img_bgr.astype(np.float32) / 255.0
    luma = (0.114 * img_f[:, :, 0] + 0.587 * img_f[:, :, 1] + 0.299 * img_f[:, :, 2])
    norm_l = np.clip(luma / max(0.18, float(np.percentile(luma, 92))), 0.08, 1.25)

    # Apply fabric finish modifiers
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    finish = str(fabric_finish or "matte").lower()
    if finish == "satin":
        fold_sheen = np.power(np.clip(norm_l, 0.0, 1.2), 1.45) * 1.22
        recolored = np.clip(target_bgr[None, None, :] * fold_sheen[..., None] + np.power(np.clip(luma, 0.0, 1.0), 3.0)[..., None] * 0.25, 0.0, 1.0)
    elif finish == "denim":
        weave = 1.0 + 0.07 * np.sin((xx + yy) * 1.15)
        recolored = np.clip(target_bgr[None, None, :] * (0.35 + 0.85 * norm_l[..., None]) * weave[..., None], 0.0, 1.0)
    elif finish == "pinstripe":
        stripe = np.where((np.mod(xx, 18.0) < 1.6), 1.28, 0.96).astype(np.float32)
        recolored = np.clip(target_bgr[None, None, :] * (0.30 + 0.88 * norm_l[..., None]) * stripe[..., None], 0.0, 1.0)
    else:
        recolored = np.clip(target_bgr[None, None, :] * (0.28 + 0.92 * norm_l[..., None]), 0.0, 1.0)

    # Slight contrast stretch for crisp white vs dark suit realism
    if style_key == "crisp_white":
        recolored = np.clip(0.32 + 0.68 * recolored, 0.0, 1.0)
    elif style_key == "black_suit":
        recolored = np.clip(recolored * 0.52, 0.0, 1.0)

    alpha = np.clip(garment_mask * strength, 0.0, 1.0)[..., None]
    out_f = img_f * (1.0 - alpha) + recolored * alpha
    out_bgr = np.clip(out_f * 255.0, 0, 255).astype(np.uint8)

    return {
        "ok": True,
        "width": int(w),
        "height": int(h),
        "outfit_style": style_key,
        "fabric_finish": finish,
        "result_image": _encode_result_jpg_url(out_bgr),
    }


def decode_image(image_bytes: bytes) -> np.ndarray:
    """Decode raw JPEG/PNG/WEBP image bytes to BGR uint8 ndarray."""
    if not image_bytes:
        raise ValueError("Empty image payload")

    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img_bgr is not None and img_bgr.size > 0:
        return img_bgr

    # Fallback to Pillow (handles edge-case WEBP/PNG/EXIF cleanly)
    try:
        with Image.open(io.BytesIO(image_bytes)) as pil_img:
            pil_img = ImageOps.exif_transpose(pil_img).convert("RGB")
            rgb = np.array(pil_img, dtype=np.uint8)
            return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    except Exception as exc:
        raise ValueError(f"Unsupported or corrupted image file: {exc}") from exc


def _encode_rgb_png_data_url(rgb_uint8: np.ndarray) -> str:
    """Encode a 3-channel opaque 24-bit RGB uint8 image as a PNG data URL.

    Never includes an alpha channel, avoiding WebGL premultiplied-alpha corruption.
    """
    if rgb_uint8.ndim != 3 or rgb_uint8.shape[2] != 3:
        raise ValueError("Expected 3-channel RGB image for opaque PNG encoding")
    pil_img = Image.fromarray(np.ascontiguousarray(rgb_uint8, dtype=np.uint8), mode="RGB")
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG", optimize=False, compress_level=3)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def _resize_max_side(img: np.ndarray, max_side: int) -> np.ndarray:
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest <= max_side:
        return img
    scale = max_side / float(longest)
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_LANCZOS4
    return cv2.resize(img, (new_w, new_h), interpolation=interp)


def _detect_faces_prior(gray_u8: np.ndarray) -> Tuple[np.ndarray, int]:
    """Return smooth elliptical 3D head/torso depth prior and count of detected faces."""
    h, w = gray_u8.shape[:2]
    prior = np.zeros((h, w), dtype=np.float32)
    faces_count = 0

    try:
        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        cascade = cv2.CascadeClassifier(cascade_path)
        if not cascade.empty():
            faces = cascade.detectMultiScale(
                gray_u8,
                scaleFactor=1.1,
                minNeighbors=5,
                minSize=(max(32, min(h, w) // 10), max(32, min(h, w) // 10)),
            )
            if len(faces) > 0:
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                for (fx, fy, fw, fh) in faces:
                    faces_count += 1
                    cx = fx + fw * 0.5
                    cy = fy + fh * 0.48
                    rx = max(fw * 0.62, 1.0)
                    ry = max(fh * 0.78, 1.0)
                    q_head = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
                    head_dome = 0.74 + 0.26 * np.sqrt(np.clip(1.0 - q_head, 0.0, 1.0))
                    head_dome = np.where(q_head <= 1.0, head_dome, 0.0)

                    # Soft torso dome below head
                    tx = cx
                    ty = fy + fh * 2.15
                    trx = max(fw * 1.65, 1.0)
                    try_r = max(fh * 1.45, 1.0)
                    q_torso = ((xx - tx) / trx) ** 2 + ((yy - ty) / try_r) ** 2
                    torso_dome = 0.66 + 0.22 * np.sqrt(np.clip(1.0 - q_torso, 0.0, 1.0))
                    torso_dome = np.where(q_torso <= 1.0, torso_dome, 0.0)

                    prior = np.maximum(prior, np.maximum(head_dome, torso_dome).astype(np.float32))
    except Exception:
        pass

    return prior, faces_count


def compute_depth_and_normals(img_bgr: np.ndarray, max_side: int = 768) -> Tuple[np.ndarray, np.ndarray, int]:
    """Compute relative depth map [0..1] and 3D RGB surface normal map uint8."""
    work = _resize_max_side(img_bgr, max_side)
    h, w = work.shape[:2]

    # Mild pre-smoothing so sensor noise doesn't contaminate depth or normals
    smooth_bgr = cv2.bilateralFilter(work, d=7, sigmaColor=36, sigmaSpace=28)
    gray_u8 = cv2.cvtColor(smooth_bgr, cv2.COLOR_BGR2GRAY)
    gray_f = gray_u8.astype(np.float32) / 255.0

    # LAB color distance from top/side border (great for foreground vs sky/wall separation)
    lab = cv2.cvtColor(smooth_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    border_pixels = np.concatenate(
        [
            lab[: max(4, h // 10), :, :].reshape(-1, 3),
            lab[:, : max(4, w // 12), :].reshape(-1, 3),
            lab[:, -max(4, w // 12) :, :].reshape(-1, 3),
        ],
        axis=0,
    )
    bg_med = np.median(border_pixels, axis=0)
    dist_bg = np.sqrt(np.sum((lab - bg_med[None, None, :]) ** 2, axis=-1))
    dist_bg = dist_bg / (np.percentile(dist_bg, 97) + 1e-6)
    dist_bg = np.clip(dist_bg, 0.0, 1.0)

    # Local gradient / focus energy saliency (sharp foreground subjects vs soft background)
    gx_s = cv2.Sobel(gray_f, cv2.CV_32F, 1, 0, ksize=3)
    gy_s = cv2.Sobel(gray_f, cv2.CV_32F, 0, 1, ksize=3)
    edge_mag = np.sqrt(gx_s * gx_s + gy_s * gy_s)
    ksize = max(15, (min(h, w) // 16) | 1)
    focus_sal = cv2.GaussianBlur(edge_mag, (ksize, ksize), sigmaX=ksize * 0.35)
    focus_sal = focus_sal / (np.percentile(focus_sal, 98) + 1e-6)
    focus_sal = np.clip(focus_sal, 0.0, 1.0)

    # Spatial composition priors: ground plane ramp + center-lower hero bias
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / max(1.0, float(w - 1))
    v = yy / max(1.0, float(h - 1))
    ground_prior = np.power(np.clip((v - 0.10) / 0.90, 0.0, 1.0), 1.15)
    center_prior = np.exp(-(((u - 0.50) / 0.38) ** 2 + ((v - 0.58) / 0.42) ** 2))

    # Combine heuristic cues cleanly
    depth = (
        0.34 * dist_bg
        + 0.24 * ground_prior
        + 0.22 * center_prior
        + 0.20 * focus_sal
    ).astype(np.float32)

    # Boost foreground if face(s) detected via Haar Cascade
    face_prior, faces_count = _detect_faces_prior(gray_u8)
    if faces_count > 0:
        face_prior = cv2.GaussianBlur(face_prior, (0, 0), sigmaX=max(4.0, min(h, w) * 0.018))
        depth = np.maximum(depth, face_prior)

    # Multi-pass edge-aware bilateral smoothing so silhouettes align cleanly
    depth_u8_init = np.clip(depth * 255.0, 0, 255).astype(np.uint8)
    d_smooth = cv2.bilateralFilter(depth_u8_init, d=9, sigmaColor=42, sigmaSpace=38)
    d_smooth = cv2.bilateralFilter(d_smooth, d=9, sigmaColor=30, sigmaSpace=26)
    depth_f = d_smooth.astype(np.float32) / 255.0

    # Robust contrast stretch so depth uses full [0..1] range
    lo = float(np.percentile(depth_f, 2))
    hi = float(np.percentile(depth_f, 99))
    if hi - lo > 0.05:
        depth_f = np.clip((depth_f - lo) / (hi - lo), 0.0, 1.0)

    # 3D Surface Normals: macro Sobel from depth + subtle micro-relief from luminance
    d_macro = cv2.GaussianBlur(depth_f, (0, 0), sigmaX=max(1.5, min(h, w) * 0.008))
    dz_dx = cv2.Sobel(d_macro, cv2.CV_32F, 1, 0, ksize=5) / 32.0
    dz_dy = cv2.Sobel(d_macro, cv2.CV_32F, 0, 1, ksize=5) / 32.0

    luma_soft = cv2.GaussianBlur(gray_f, (0, 0), sigmaX=1.2)
    dl_dx = cv2.Sobel(luma_soft, cv2.CV_32F, 1, 0, ksize=3) / 8.0
    dl_dy = cv2.Sobel(luma_soft, cv2.CV_32F, 0, 1, ksize=3) / 8.0

    # Image space (+x right, +y down, +z toward camera)
    fg_relief = 0.35 + 0.65 * depth_f
    nx = -(dz_dx * 14.0 + dl_dx * 2.2 * fg_relief)
    ny = -(dz_dy * 14.0 + dl_dy * 2.2 * fg_relief)
    nz = np.ones_like(depth_f, dtype=np.float32)

    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx *= inv_len
    ny *= inv_len
    nz = np.maximum(nz * inv_len, 0.05)

    normals = np.stack([nx, ny, nz], axis=-1)
    normal_rgb = np.clip((normals * 0.5 + 0.5) * 255.0, 0, 255).astype(np.uint8)
    return depth_f, normal_rgb, faces_count


def analyze_depth_and_normals(image_bytes: bytes) -> Dict[str, Any]:
    """Return JSON payload with TWO separate opaque 24-bit RGB PNG data URLs."""
    img_bgr = decode_image(image_bytes)
    depth_f, normal_rgb, faces_count = compute_depth_and_normals(img_bgr, max_side=768)
    h, w = depth_f.shape[:2]

    depth_u8 = np.clip(depth_f * 255.0, 0, 255).astype(np.uint8)
    depth_rgb = np.stack([depth_u8, depth_u8, depth_u8], axis=-1)

    return {
        "ok": True,
        "width": int(w),
        "height": int(h),
        "faces_detected": int(faces_count),
        "depth_map": _encode_rgb_png_data_url(depth_rgb),
        "normal_map": _encode_rgb_png_data_url(normal_rgb),
    }


def apply_free_pipeline(
    img_bgr: np.ndarray,
    shadow_lift: float = 0.65,
    denoise: float = 0.50,
    warmth: float = 0.0,
    contrast: float = 0.15,
    clarity: float = 0.25,
) -> np.ndarray:
    """Apply fast highlight-safe shadow rescue, colored denoising, warmth & clarity."""
    shadow_lift = _clamp(shadow_lift, 0.0, 1.5)
    denoise = _clamp(denoise, 0.0, 1.0)
    warmth = _clamp(warmth, -1.0, 1.0)
    contrast = _clamp(contrast, -0.5, 1.0)
    clarity = _clamp(clarity, 0.0, 1.0)

    work = _resize_max_side(img_bgr, 1920)

    # Fast colored denoising scaled smoothly by denoise parameter
    if denoise > 0.02:
        h_luma = 1.5 + 6.5 * denoise
        h_color = 2.5 + 8.5 * denoise
        work = cv2.fastNlMeansDenoisingColored(
            work,
            None,
            h=h_luma,
            hColor=h_color,
            templateWindowSize=5,
            searchWindowSize=15,
        )

    # Convert to CIE LAB for perceptual highlight-safe tone mapping
    lab = cv2.cvtColor(work, cv2.COLOR_BGR2LAB).astype(np.float32)
    L_u8 = np.clip(lab[:, :, 0], 0, 255).astype(np.uint8)
    L_norm = lab[:, :, 0] / 255.0

    # Adaptive highlight-safe shadow lift (leaves bright sunset skies > 165 safe!)
    if shadow_lift > 0.005:
        gamma = max(0.30, 1.0 - 0.56 * min(shadow_lift, 1.25))
        lifted = np.power(np.clip(L_norm, 1e-5, 1.0), gamma)
        # Preferentially target shadows (L < ~165 / 255)
        w_shadow = np.clip((0.68 - L_norm) / 0.44, 0.0, 1.0)
        w_shadow = w_shadow * w_shadow * (3.0 - 2.0 * w_shadow)
        # Extra gentle toe lift for very deep backlit faces (L < 0.28)
        toe_boost = np.clip((0.30 - L_norm) / 0.30, 0.0, 1.0) * 0.14 * min(shadow_lift, 1.2)
        L_out = L_norm * (1.0 - w_shadow) + lifted * w_shadow + toe_boost
        L_out = np.clip(L_out, 0.0, 1.0)
    else:
        L_out = L_norm

    # Gentle CLAHE local contrast blended subtly to add pop without halos
    if contrast > 0.02 or clarity > 0.02:
        clahe = cv2.createCLAHE(clipLimit=1.5 + 1.2 * max(0.0, contrast), tileGridSize=(8, 8))
        L_clahe = clahe.apply(np.clip(L_out * 255.0, 0, 255).astype(np.uint8)).astype(np.float32) / 255.0
        blend = min(0.28, 0.14 * max(0.0, contrast) + 0.14 * clarity)
        L_out = L_out * (1.0 - blend) + L_clahe * blend

    # Smooth S-curve contrast around mid-gray
    if abs(contrast) > 0.005:
        strength = contrast * 0.42
        s_curve = L_out + strength * (L_out - 0.5) * (1.0 - 4.0 * (L_out - 0.5) ** 2)
        L_out = np.clip(s_curve, 0.0, 1.0)

    lab[:, :, 0] = np.clip(L_out * 255.0, 0.0, 255.0)
    # Warmth shift in CIE a/b channels (positive = golden amber, negative = cool twilight)
    if abs(warmth) > 0.005:
        lab[:, :, 1] = np.clip(lab[:, :, 1] + warmth * 3.8, 0.0, 255.0)
        lab[:, :, 2] = np.clip(lab[:, :, 2] + warmth * 16.5, 0.0, 255.0)

    out_bgr = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)

    # Midtone clarity via subtle luminance unsharp mask
    if clarity > 0.02:
        blur = cv2.GaussianBlur(out_bgr, (0, 0), sigmaX=1.6)
        amount = 0.25 + 0.65 * clarity
        out_bgr = cv2.addWeighted(out_bgr, 1.0 + amount, blur, -amount, 0)

    return out_bgr


def process_free_enhance(
    image_bytes: bytes,
    shadow_lift: float = 0.65,
    denoise: float = 0.50,
    warmth: float = 0.0,
    contrast: float = 0.15,
    clarity: float = 0.25,
    ocr_crisp: float = 0.0,
    aspect: str = "original",
    target_mp: float = 0.0,
    custom_w: int = 0,
    custom_h: int = 0,
    out_format: str = "jpg",
    quality: int = 95,
    frame_style: str = "none",
) -> Tuple[bytes, int, int, str, str]:
    """Run free HD enhancement pipeline and encode watermark-free JPEG/PNG/WebP."""
    img_bgr = decode_image(image_bytes)
    enhanced = apply_free_pipeline(
        img_bgr,
        shadow_lift=shadow_lift,
        denoise=denoise,
        warmth=warmth,
        contrast=contrast,
        clarity=clarity,
    )
    enhanced = apply_ocr_crisp(enhanced, ocr_crisp)
    enhanced = _center_crop_aspect(enhanced, aspect)
    enhanced = _resize_to_target(
        enhanced,
        target_mp=target_mp,
        custom_w=custom_w,
        custom_h=custom_h,
        default_max_side=1920,
        hard_max_side=2560,
        max_mp=4.0,
        preserve_upscale=False,
    )
    enhanced = _apply_social_frame(enhanced, frame_style)
    h, w = enhanced.shape[:2]
    data, ct, ext = _encode_image_format(enhanced, out_format=out_format, quality=quality)
    return data, int(w), int(h), ct, ext


def _apply_3d_relight(
    rgb_f: np.ndarray,
    depth: np.ndarray,
    normals: np.ndarray,
    light_x: float,
    light_y: float,
    light_z: float,
    light_intensity: float,
    light_color: str,
    ambient_dim: float,
) -> np.ndarray:
    """Apply 3D Lambertian + Blinn-Phong point relighting in float32 RGB [0..1]."""
    h, w = rgb_f.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xx / max(1.0, float(w - 1))
    v = yy / max(1.0, float(h - 1))
    z = depth * 0.35

    # Studio background ambient dimming for separation
    if ambient_dim > 0.005:
        bg_factor = 1.0 - 0.62 * _clamp(ambient_dim, 0.0, 1.0) * np.power(1.0 - depth, 1.25)
        rgb_f = rgb_f * bg_factor[..., None]

    if light_intensity <= 0.005:
        return np.clip(rgb_f, 0.0, 1.0)

    def _point_light(lx: float, ly: float, lz: float, col: Tuple[float, float, float], power: float) -> np.ndarray:
        dx = lx - u
        dy = ly - v
        dz = lz - z
        dist2 = dx * dx + dy * dy + dz * dz + 1e-6
        inv_dist = 1.0 / np.sqrt(dist2)
        L_x = dx * inv_dist
        L_y = dy * inv_dist
        L_z = dz * inv_dist

        atten = 1.0 / (1.0 + 1.05 * dist2)
        ndotl = np.clip(normals[:, :, 0] * L_x + normals[:, :, 1] * L_y + normals[:, :, 2] * L_z, 0.0, 1.0)

        # Soft Blinn-Phong specular highlight weighted by foreground depth
        hx = L_x
        hy = L_y
        hz = L_z + 1.0
        h_inv = 1.0 / np.sqrt(hx * hx + hy * hy + hz * hz + 1e-6)
        ndoth = np.clip(
            normals[:, :, 0] * hx * h_inv + normals[:, :, 1] * hy * h_inv + normals[:, :, 2] * hz * h_inv,
            0.0,
            1.0,
        )
        fg_weight = 0.12 + 0.88 * np.power(depth, 1.35)
        spec = np.power(ndoth, 24.0) * 0.45 * fg_weight

        diffuse_amt = (ndotl * 0.85 * fg_weight + spec) * atten * power
        col_arr = np.array(col, dtype=np.float32)
        # Blend multiplicative albedo illumination + additive soft sheen
        return (rgb_f * col_arr * (diffuse_amt[..., None] * 1.15)) + (col_arr * (diffuse_amt[..., None] * 0.14))

    palette = {
        "golden_hour": (1.00, 0.79, 0.48),
        "rembrandt_soft": (1.00, 0.91, 0.78),
        "moonlight_cool": (0.58, 0.78, 1.00),
        "sunset_rim": (1.00, 0.50, 0.28),
    }

    if light_color == "neon_cyber":
        # Dual opposing magenta & cyan studio rim lights
        contrib_a = _point_light(light_x, light_y, light_z, (1.00, 0.22, 0.78), light_intensity * 0.78)
        contrib_b = _point_light(1.0 - light_x, max(0.1, min(0.9, light_y + 0.08)), light_z, (0.16, 0.92, 1.00), light_intensity * 0.78)
        lit = rgb_f + contrib_a + contrib_b
    else:
        col = palette.get(light_color, palette["golden_hour"])
        lit = rgb_f + _point_light(light_x, light_y, light_z, col, light_intensity)

    # Gentle photographic highlight roll-off (Reinhard-inspired knee above 0.85)
    over = np.maximum(lit - 0.85, 0.0)
    lit = np.where(lit > 0.85, 0.85 + over / (1.0 + over * 1.8), lit)
    return np.clip(lit, 0.0, 1.0)


def _apply_dslr_bokeh(
    rgb_f: np.ndarray,
    depth: np.ndarray,
    bokeh_blur: float,
    focal_depth: float,
) -> np.ndarray:
    """Apply circular disk aperture f/1.4 bokeh with highlight orb bloom."""
    bokeh_blur = _clamp(bokeh_blur, 0.0, 1.0)
    if bokeh_blur <= 0.02:
        return rgb_f

    h, w = rgb_f.shape[:2]
    scale = max(h, w) / 1280.0
    radius = int(round(6 + bokeh_blur * 19.0 * scale))
    radius = max(5, min(27, radius))
    ksize = radius * 2 + 1

    # Crisp flat-topped circular optical aperture kernel for unmistakable f/1.4 bokeh orbs
    kernel = np.zeros((ksize, ksize), dtype=np.float32)
    cv2.circle(kernel, (radius, radius), radius, 1.0, thickness=-1, lineType=cv2.LINE_AA)
    kernel = cv2.GaussianBlur(kernel, (3, 3), sigmaX=0.4)
    kernel /= float(np.sum(kernel)) + 1e-8

    # Non-linear highlight boost before disk convolution so pinpoint lights bloom into luminous orbs
    luma = 0.299 * rgb_f[:, :, 0] + 0.587 * rgb_f[:, :, 1] + 0.114 * rgb_f[:, :, 2]
    hi_boost = np.clip((luma - 0.62) / 0.34, 0.0, 1.0)
    # Weight primarily background pixels so bright foreground rim doesn't bleed heavily
    bg_weight = np.clip(1.0 - (depth - focal_depth) * 1.8, 0.20, 1.0)
    boosted = rgb_f * (1.0 + (hi_boost * hi_boost * 6.5 * bokeh_blur * bg_weight)[..., None])

    blurred = cv2.filter2D(np.ascontiguousarray(boosted, dtype=np.float32), -1, kernel, borderType=cv2.BORDER_REFLECT)
    blurred = np.clip(blurred, 0.0, 1.0)

    # Smooth Circle-of-Confusion transition from sharp focal plane to blurred background/foreground
    coc = np.clip((np.abs(depth - _clamp(focal_depth, 0.0, 1.0)) - 0.08) / 0.34, 0.0, 1.0)
    coc = coc * coc * (3.0 - 2.0 * coc)
    coc = cv2.GaussianBlur(coc.astype(np.float32), (0, 0), sigmaX=2.2)

    return np.clip(rgb_f * (1.0 - coc[..., None]) + blurred * coc[..., None], 0.0, 1.0)


def _apply_film_lut(rgb_f: np.ndarray, film_lut: str) -> np.ndarray:
    """Apply subtle photographic film-stock color emulation."""
    if film_lut == "portra_400":
        # Warm filmic lifted toe, golden skin mids, creamy slightly muted highlights
        out = np.empty_like(rgb_f)
        out[:, :, 0] = np.clip(0.025 + rgb_f[:, :, 0] * 1.02, 0.0, 1.0)
        out[:, :, 1] = np.clip(0.018 + rgb_f[:, :, 1] * 0.99, 0.0, 1.0)
        out[:, :, 2] = np.clip(0.012 + rgb_f[:, :, 2] * 0.93, 0.0, 1.0)
        # Mild pastel highlight shoulder
        out = np.power(out, 0.96)
        luma = (0.299 * out[:, :, 0] + 0.587 * out[:, :, 1] + 0.114 * out[:, :, 2])[..., None]
        return np.clip(luma + (out - luma) * 1.06, 0.0, 1.0)

    if film_lut == "cinestill_800t":
        # Cool tungsten cyan shadows, warm amber highlights & subtle halation glow
        luma = 0.299 * rgb_f[:, :, 0] + 0.587 * rgb_f[:, :, 1] + 0.114 * rgb_f[:, :, 2]
        shad = np.clip(1.0 - luma * 1.5, 0.0, 1.0)[..., None]
        high = np.clip((luma - 0.52) / 0.48, 0.0, 1.0)[..., None]
        out = rgb_f + shad * np.array([-0.025, 0.012, 0.055], dtype=np.float32) + high * np.array([0.055, 0.015, -0.025], dtype=np.float32)
        # Classic red-orange halation around ultra-bright highlights
        bright = np.clip((luma - 0.80) / 0.20, 0.0, 1.0)
        halo = cv2.GaussianBlur(bright, (0, 0), sigmaX=9.0)[..., None]
        out += halo * np.array([0.22, 0.05, 0.02], dtype=np.float32)
        return np.clip(out, 0.0, 1.0)

    if film_lut == "leica_bw":
        # Dramatic silver-gelatin monochrome favoring crisp red-channel skin luminance
        mono = 0.42 * rgb_f[:, :, 0] + 0.46 * rgb_f[:, :, 1] + 0.12 * rgb_f[:, :, 2]
        mono = np.clip(0.5 + (mono - 0.5) * 1.24, 0.0, 1.0)
        # Rich filmic shadow curve
        mono = np.power(mono, 1.04)
        return np.stack([mono, mono, mono], axis=-1)

    return rgb_f


def process_vip_4k(image_bytes: bytes, params: Dict[str, Any]) -> Tuple[bytes, int, int, str, str]:
    """Run full 3D Relight + f/1.4 Bokeh + Film LUT + OCR Crisp + Social Crop + up to 24MP Export."""
    shadow_lift = float(params.get("shadow_lift", 0.65))
    denoise = float(params.get("denoise", 0.50))
    warmth = float(params.get("warmth", 0.0))
    contrast = float(params.get("contrast", 0.15))
    clarity = float(params.get("clarity", 0.25))
    ocr_crisp = float(params.get("ocr_crisp", 0.0))

    light_x = _clamp(float(params.get("light_x", 0.35)), 0.0, 1.0)
    light_y = _clamp(float(params.get("light_y", 0.30)), 0.0, 1.0)
    light_z = _clamp(float(params.get("light_z", 0.55)), 0.15, 1.5)
    light_intensity = _clamp(float(params.get("light_intensity", 0.85)), 0.0, 2.0)
    light_color = str(params.get("light_color", "golden_hour")).strip().lower()
    ambient_dim = _clamp(float(params.get("ambient_dim", 0.25)), 0.0, 1.0)

    bokeh_blur = _clamp(float(params.get("bokeh_blur", 0.35)), 0.0, 1.0)
    focal_depth = _clamp(float(params.get("focal_depth", 0.78)), 0.0, 1.0)
    film_lut = str(params.get("film_lut", "none")).strip().lower()

    aspect = str(params.get("aspect", "original")).strip().lower()
    target_mp = float(params.get("target_mp", 0.0))
    custom_w = int(params.get("custom_w", 0))
    custom_h = int(params.get("custom_h", 0))
    out_format = str(params.get("out_format", "jpg")).strip().lower()
    quality = int(params.get("quality", 95))
    frame_style = str(params.get("frame_style", "none")).strip().lower()

    # 1. Shadow rescue & colored denoising at working resolution (<= 1920px)
    img_bgr = decode_image(image_bytes)
    enhanced_bgr = apply_free_pipeline(
        img_bgr,
        shadow_lift=shadow_lift,
        denoise=denoise,
        warmth=warmth,
        contrast=contrast,
        clarity=clarity,
    )
    h, w = enhanced_bgr.shape[:2]

    # 2. Compute depth & 3D normals matching exact working resolution
    depth_small, normal_rgb_small, _ = compute_depth_and_normals(enhanced_bgr, max_side=768)
    depth = cv2.resize(depth_small, (w, h), interpolation=cv2.INTER_LINEAR)
    normal_rgb = cv2.resize(normal_rgb_small, (w, h), interpolation=cv2.INTER_LINEAR)
    normals = (normal_rgb.astype(np.float32) / 255.0) * 2.0 - 1.0
    n_len = np.sqrt(np.sum(normals * normals, axis=-1, keepdims=True)) + 1e-8
    normals = normals / n_len

    # 3. 3D Directional/Point Relighting
    rgb_f = cv2.cvtColor(enhanced_bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    rgb_f = _apply_3d_relight(
        rgb_f,
        depth=depth,
        normals=normals,
        light_x=light_x,
        light_y=light_y,
        light_z=light_z,
        light_intensity=light_intensity,
        light_color=light_color,
        ambient_dim=ambient_dim,
    )

    # 4. Optical DSLR f/1.4 Depth-of-Field Bokeh
    rgb_f = _apply_dslr_bokeh(rgb_f, depth=depth, bokeh_blur=bokeh_blur, focal_depth=focal_depth)

    # 5. Film Stock LUT
    rgb_f = _apply_film_lut(rgb_f, film_lut=film_lut)

    # 6. Crop social aspect, resize to exact target MP / custom WxH (default 3840px 4K UHD), OCR crisp & frame
    work_bgr = cv2.cvtColor(np.clip(rgb_f * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
    work_bgr = _center_crop_aspect(work_bgr, aspect)
    upscaled = _resize_to_target(
        work_bgr,
        target_mp=target_mp,
        custom_w=custom_w,
        custom_h=custom_h,
        default_max_side=3840,
        hard_max_side=6400,
        max_mp=24.0,
        preserve_upscale=True,
    )

    # Luminance-only detail synthesis unsharp mask (prevents color fringing)
    ycrcb = cv2.cvtColor(upscaled, cv2.COLOR_BGR2YCrCb)
    y_ch = ycrcb[:, :, 0].astype(np.float32)
    y_blur = cv2.GaussianBlur(y_ch, (0, 0), sigmaX=1.35)
    y_sharp = y_ch + 0.42 * (y_ch - y_blur)
    ycrcb[:, :, 0] = np.clip(y_sharp, 0, 255).astype(np.uint8)
    final_bgr = cv2.cvtColor(ycrcb, cv2.COLOR_YCrCb2BGR)
    final_bgr = apply_ocr_crisp(final_bgr, ocr_crisp)
    final_bgr = _apply_social_frame(final_bgr, frame_style)

    out_h, out_w = final_bgr.shape[:2]
    data, ct, ext = _encode_image_format(final_bgr, out_format=out_format, quality=quality)
    return data, int(out_w), int(out_h), ct, ext
