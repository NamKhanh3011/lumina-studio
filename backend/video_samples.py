"""Generate 3 animated 4-second 640x360 24fps WebM (VP80) demo video clips for CineGrade."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Dict, List

import cv2
import numpy as np

BASE_DIR = Path(__file__).resolve().parent.parent
SAMPLES_DIR = BASE_DIR / "frontend" / "video" / "samples"
MANIFEST_PATH = SAMPLES_DIR / "manifest.json"

WIDTH = 640
HEIGHT = 360
FPS = 24.0
NUM_FRAMES = 96  # 4.0 seconds

SAMPLES_METADATA: List[Dict[str, Any]] = [
    {
        "id": "night_neon_vlog",
        "title": "Night Neon Street",
        "subtitle": "Twilight Vlog · Headlight Bokeh",
        "flaw": "Crushed shadows, flat ISO grain & dull neon sign glow",
        "url": "./samples/night_neon_vlog.webm",
        "duration_sec": 4.0,
        "suggested_lut": "cyber_neon",
    },
    {
        "id": "sunset_backlit_walk",
        "title": "Sunset Backlit Walk",
        "subtitle": "Golden Hour · Silhouette Motion",
        "flaw": "Underexposed walking subject vs bright glowing sky",
        "url": "./samples/sunset_backlit_walk.webm",
        "duration_sec": 4.0,
        "suggested_lut": "golden_vlog",
    },
    {
        "id": "studio_talking_head",
        "title": "Dim Studio Desk",
        "subtitle": "Indoor Creator · Flat Lighting",
        "flaw": "Low contrast midtones & muted practical lamp warmth",
        "url": "./samples/studio_talking_head.webm",
        "duration_sec": 4.0,
        "suggested_lut": "kodak_2383",
    },
]


def _make_uv(w: int = WIDTH, h: int = HEIGHT):
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    return xx / float(w), yy / float(h), xx, yy


def _write_webm(out_path: Path, frame_fn) -> None:
    fourcc = cv2.VideoWriter_fourcc(*"VP80")
    writer = cv2.VideoWriter(str(out_path), fourcc, FPS, (WIDTH, HEIGHT))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open cv2.VideoWriter (VP80) for {out_path}")
    try:
        for i in range(NUM_FRAMES):
            t = i / float(NUM_FRAMES)  # [0, 1)
            bgr = frame_fn(i, t)
            writer.write(bgr)
    finally:
        writer.release()


def _build_night_neon_vlog() -> np.ndarray:
    """Precompute static backdrop + return per-frame renderer for drifting neon bokeh & silhouette."""
    u, v, xx, yy = _make_uv()
    rng = np.random.default_rng(2027)

    # Twilight blue-black city sky -> wet asphalt street
    sky = np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)
    sky[:, :, 0] = 0.03 + 0.05 * np.clip(v / 0.62, 0.0, 1.0)
    sky[:, :, 1] = 0.04 + 0.06 * np.clip(v / 0.62, 0.0, 1.0)
    sky[:, :, 2] = 0.08 + 0.11 * np.clip(v / 0.62, 0.0, 1.0)

    # City skyline silhouettes
    bldg_h = (
        0.54
        - 0.22 * ((u > 0.04) & (u < 0.18)).astype(np.float32)
        - 0.30 * ((u > 0.20) & (u < 0.34)).astype(np.float32)
        - 0.18 * ((u > 0.38) & (u < 0.56)).astype(np.float32)
        - 0.28 * ((u > 0.66) & (u < 0.81)).astype(np.float32)
        - 0.24 * ((u > 0.83) & (u < 0.96)).astype(np.float32)
    )
    bldg_mask = (v >= bldg_h) & (v <= 0.64)
    sky[bldg_mask] *= 0.32

    # Wet street plane (y > 0.62)
    road_mask = v > 0.62
    sky[road_mask] = np.array([0.035, 0.040, 0.055], dtype=np.float32)

    # Neon sign base boxes (left cyan, right magenta/amber)
    cyan_sign = ((u > 0.10) & (u < 0.22) & (v > 0.29) & (v < 0.36)).astype(np.float32)
    pink_sign = ((u > 0.72) & (u < 0.87) & (v > 0.25) & (v < 0.33)).astype(np.float32)
    amber_sign = ((u > 0.74) & (u < 0.82) & (v > 0.38) & (v < 0.43)).astype(np.float32)

    # Pinpoint lights metadata: (base_u, v, speed, radius, col_rgb)
    lights = [
        (0.08, 0.56, 0.28, 7.0, (1.00, 0.74, 0.30)),
        (0.24, 0.57, 0.28, 5.5, (1.00, 0.88, 0.55)),
        (0.41, 0.59, -0.22, 6.2, (1.00, 0.28, 0.40)),
        (0.58, 0.58, -0.22, 5.8, (1.00, 0.40, 0.58)),
        (0.76, 0.55, 0.18, 6.5, (0.28, 0.92, 1.00)),
        (0.91, 0.56, -0.30, 5.2, (1.00, 0.78, 0.36)),
        (0.15, 0.48, 0.08, 4.4, (0.30, 0.88, 1.00)),
        (0.32, 0.46, 0.05, 4.8, (1.00, 0.70, 0.28)),
        (0.62, 0.47, -0.06, 4.5, (1.00, 0.36, 0.62)),
        (0.84, 0.49, -0.08, 5.0, (0.32, 0.95, 1.00)),
        (0.48, 0.52, 0.12, 4.0, (1.00, 0.85, 0.62)),
        (0.69, 0.53, -0.14, 4.2, (1.00, 0.62, 0.25)),
    ]

    def render(i: int, t: float) -> np.ndarray:
        frame = sky.copy()
        pulse_c = 0.78 + 0.22 * math.sin(t * 2.0 * math.pi * 2.0)
        pulse_p = 0.82 + 0.18 * math.sin(t * 2.0 * math.pi * 3.0 + 1.1)

        # Glowing neon signs
        glow_c = cv2.GaussianBlur(cyan_sign, (0, 0), sigmaX=12.0)
        glow_p = cv2.GaussianBlur(pink_sign, (0, 0), sigmaX=13.0)
        glow_a = cv2.GaussianBlur(amber_sign, (0, 0), sigmaX=8.0)
        frame += (cyan_sign * 0.85 + glow_c * 0.60)[..., None] * np.array([0.16, 0.90, 1.00], dtype=np.float32) * pulse_c
        frame += (pink_sign * 0.82 + glow_p * 0.58)[..., None] * np.array([1.00, 0.26, 0.62], dtype=np.float32) * pulse_p
        frame += (amber_sign * 0.80 + glow_a * 0.45)[..., None] * np.array([1.00, 0.70, 0.22], dtype=np.float32)

        # Drifting traffic headlights & bokeh orbs + road reflections
        for bu, lv, spd, rad, col in lights:
            lu = (bu + spd * t) % 1.0
            px = lu * WIDTH
            py = lv * HEIGHT
            d2 = (xx - px) ** 2 + (yy - py) ** 2
            core = np.exp(-d2 / (2.0 * (rad * 0.55) ** 2))
            halo = np.exp(-d2 / (2.0 * (rad * 2.3) ** 2)) * 0.38
            c_arr = np.array(col, dtype=np.float32)
            frame += (core[..., None] * 0.95 + halo[..., None]) * c_arr

            # Wet asphalt vertical streak reflection
            rx = np.exp(-((xx - px) / (rad * 2.1)) ** 2)
            ry = np.exp(-((v - 0.77) / 0.14) ** 2) * road_mask.astype(np.float32)
            frame += (rx * ry * 0.34)[..., None] * c_arr

        # Underexposed foreground vlog silhouette gently breathing/walking
        cx = 0.47 + 0.035 * math.sin(t * 2.0 * math.pi)
        bob = 0.012 * math.sin(t * 4.0 * math.pi)
        aspect = WIDTH / float(HEIGHT)
        head = (((u - cx) * aspect) / 0.125) ** 2 + ((v - (0.46 + bob)) / 0.185) ** 2 < 1.0
        shoulders = (v > (0.65 + bob)) & (np.abs(u - cx) < 0.165 - 0.04 * np.clip(0.88 - v, 0.0, 0.25))
        sil = np.clip(cv2.GaussianBlur((head | shoulders).astype(np.float32), (0, 0), sigmaX=1.4), 0.0, 1.0)
        # Subtle dark silhouette + faint cyan/magenta rim edge
        fg_col = np.array([0.07, 0.08, 0.11], dtype=np.float32)
        rim_l = np.clip((cx - u) * 8.0, 0.0, 1.0) * (sil > 0.05) * (sil < 0.85)
        rim_r = np.clip((u - cx) * 8.0, 0.0, 1.0) * (sil > 0.05) * (sil < 0.85)
        frame = frame * (1.0 - sil[..., None]) + fg_col * sil[..., None]
        frame += rim_l[..., None] * np.array([0.16, 0.85, 1.00], dtype=np.float32) * 0.55
        frame += rim_r[..., None] * np.array([1.00, 0.30, 0.62], dtype=np.float32) * 0.50

        # Subtle ISO noise so shadow rescue + grain grading show clearly
        noise = rng.normal(0.0, 0.014, (HEIGHT, WIDTH, 3)).astype(np.float32)
        rgb = np.clip(frame + noise, 0.0, 1.0)
        return cv2.cvtColor((rgb * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR)

    return render


def _build_sunset_backlit_walk():
    """Golden sunset sky with drifting clouds, glowing sun lens flare & walking silhouette."""
    u, v, xx, yy = _make_uv()
    rng = np.random.default_rng(3031)

    base_sky = np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)
    stops = [
        (0.00, np.array([0.12, 0.16, 0.34], dtype=np.float32)),
        (0.28, np.array([0.48, 0.24, 0.36], dtype=np.float32)),
        (0.50, np.array([0.90, 0.42, 0.20], dtype=np.float32)),
        (0.68, np.array([1.00, 0.76, 0.32], dtype=np.float32)),
        (0.84, np.array([0.98, 0.84, 0.52], dtype=np.float32)),
        (1.00, np.array([0.36, 0.20, 0.14], dtype=np.float32)),
    ]
    for k in range(len(stops) - 1):
        t0, c0 = stops[k]
        t1, c1 = stops[k + 1]
        m = np.clip((v - t0) / (t1 - t0), 0.0, 1.0)
        mask = (v >= t0) & (v <= t1)
        for ch in range(3):
            base_sky[:, :, ch] = np.where(mask, c0[ch] * (1.0 - m) + c1[ch] * m, base_sky[:, :, ch])

    hill_a = 0.71 + 0.032 * np.sin(u * 5.8 + 0.5)
    hill_b = 0.80 + 0.025 * np.cos(u * 4.2 + 1.1)
    aspect = WIDTH / float(HEIGHT)

    def render(i: int, t: float) -> np.ndarray:
        frame = base_sky.copy()
        # Gently drifting golden cloud band
        drift = t * 0.25
        cloud = (
            np.exp(-((v - 0.28) / 0.14) ** 2)
            * np.clip(0.5 + 0.5 * np.sin((u + drift) * 14.0) * np.cos(v * 20.0), 0.0, 1.0)
        )
        frame = frame * (1.0 - 0.28 * cloud[..., None]) + np.array([1.0, 0.68, 0.38], dtype=np.float32) * (0.28 * cloud[..., None])

        # Sweeping sun behind clouds + flare
        sx = 0.68 - 0.06 * math.sin(t * 2.0 * math.pi)
        sy = 0.46 + 0.02 * math.cos(t * 2.0 * math.pi)
        d_sun = np.sqrt(((u - sx) * aspect) ** 2 + (v - sy) ** 2)
        halo = np.exp(-d_sun * 3.8) * 0.62 + np.exp(-d_sun * 11.0) * 0.55
        disk = np.clip((0.068 - d_sun) / 0.015, 0.0, 1.0)
        frame += halo[..., None] * np.array([1.0, 0.72, 0.34], dtype=np.float32)
        frame = frame * (1.0 - disk[..., None]) + np.array([1.0, 0.96, 0.86], dtype=np.float32) * disk[..., None]

        # Subtle floating bokeh flare opposite the sun
        fx = 1.0 - sx
        fy = 1.0 - sy * 0.92
        d_f = np.sqrt(((u - fx) * aspect) ** 2 + (v - fy) ** 2)
        flare = np.exp(-d_f * 9.0) * 0.18
        frame += flare[..., None] * np.array([1.0, 0.62, 0.30], dtype=np.float32)

        # Layered hills
        ma = np.clip((v - hill_a) * 110.0, 0.0, 1.0)
        mb = np.clip((v - hill_b) * 110.0, 0.0, 1.0)
        frame = frame * (1.0 - ma[..., None]) + np.array([0.36, 0.19, 0.17], dtype=np.float32) * ma[..., None]
        frame = frame * (1.0 - mb[..., None]) + np.array([0.16, 0.10, 0.11], dtype=np.float32) * mb[..., None]

        # Backlit walking figure moving left-to-right slowly
        cx = 0.28 + 0.36 * t
        bob = 0.015 * abs(math.sin(t * 6.0 * math.pi))
        head = (((u - cx) * aspect) / 0.095) ** 2 + ((v - (0.44 - bob)) / 0.135) ** 2 < 1.0
        neck = (np.abs(u - cx) < 0.030) & (v > 0.54 - bob) & (v < 0.62 - bob)
        torso = (np.abs(u - cx) < 0.088) & (v > 0.59 - bob) & (v < 0.84)
        sil = np.clip(cv2.GaussianBlur((head | neck | torso).astype(np.float32), (0, 0), sigmaX=1.2), 0.0, 1.0)

        fg_dark = np.array([0.09, 0.07, 0.08], dtype=np.float32)
        rim = np.clip((sil > 0.08) & (sil < 0.82), 0.0, 1.0).astype(np.float32)
        frame = frame * (1.0 - sil[..., None]) + fg_dark * sil[..., None]
        frame += rim[..., None] * np.array([1.0, 0.72, 0.32], dtype=np.float32) * 0.72

        noise = rng.normal(0.0, 0.010, (HEIGHT, WIDTH, 3)).astype(np.float32)
        rgb = np.clip(frame + noise, 0.0, 1.0)
        return cv2.cvtColor((rgb * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR)

    return render


def _build_studio_talking_head():
    """Dim flat indoor creator desk scene with gentle dolly pan & warm practical desk lamp."""
    u, v, xx, yy = _make_uv()
    rng = np.random.default_rng(4049)
    aspect = WIDTH / float(HEIGHT)

    # Flat muted charcoal-taupe studio wall
    wall = np.zeros((HEIGHT, WIDTH, 3), dtype=np.float32)
    wall[:, :, 0] = 0.21
    wall[:, :, 1] = 0.22
    wall[:, :, 2] = 0.24

    def render(i: int, t: float) -> np.ndarray:
        pan = 0.025 * math.sin(t * 2.0 * math.pi)
        uu = u + pan
        frame = wall.copy()

        # Soft cool daylight window left
        win = ((uu > 0.06) & (uu < 0.32) & (v > 0.12) & (v < 0.58)).astype(np.float32)
        win_glow = cv2.GaussianBlur(win, (0, 0), sigmaX=16.0)
        frame += win_glow[..., None] * np.array([0.22, 0.28, 0.35], dtype=np.float32)
        frame = frame * (1.0 - win[..., None] * 0.6) + np.array([0.46, 0.52, 0.58], dtype=np.float32) * (win[..., None] * 0.6)

        # Floating wooden shelf right
        shelf = ((uu > 0.60) & (uu < 0.94) & (v > 0.38) & (v < 0.41)).astype(np.float32)
        frame = frame * (1.0 - shelf[..., None]) + np.array([0.24, 0.17, 0.12], dtype=np.float32) * shelf[..., None]

        # Warm glowing practical desk lamp on right
        lx, ly = 0.78 - pan, 0.56
        dl = np.sqrt(((u - lx) * aspect) ** 2 + (v - ly) ** 2)
        lamp_pulse = 0.90 + 0.10 * math.sin(t * 2.0 * math.pi * 1.5)
        lamp_glow = np.exp(-dl * 4.5) * 0.45 * lamp_pulse
        frame += lamp_glow[..., None] * np.array([1.0, 0.66, 0.28], dtype=np.float32)
        bulb = np.clip((0.048 - dl) / 0.015, 0.0, 1.0)
        frame = frame * (1.0 - bulb[..., None]) + np.array([1.0, 0.88, 0.62], dtype=np.float32) * bulb[..., None]

        # Desk foreground
        desk = (v > 0.74).astype(np.float32)
        frame = frame * (1.0 - desk[..., None]) + np.array([0.16, 0.12, 0.09], dtype=np.float32) * desk[..., None]

        # Creator bust (centered, slightly flat & dim)
        cx = 0.49
        bob = 0.008 * math.sin(t * 4.0 * math.pi)
        head = (((u - cx) * aspect) / 0.115) ** 2 + ((v - (0.44 + bob)) / 0.165) ** 2 < 1.0
        shoulders = (v > 0.61 + bob) & (v < 0.82) & (np.abs(u - cx) < 0.18)
        fg = np.clip(cv2.GaussianBlur((head | shoulders).astype(np.float32), (0, 0), sigmaX=1.5), 0.0, 1.0)
        skin_mask = np.clip(cv2.GaussianBlur(head.astype(np.float32), (0, 0), sigmaX=2.0), 0.0, 1.0)
        jacket_col = np.array([0.14, 0.15, 0.18], dtype=np.float32)
        skin_col = np.array([0.46, 0.35, 0.29], dtype=np.float32)
        person = jacket_col * (1.0 - skin_mask[..., None]) + skin_col * skin_mask[..., None]
        frame = frame * (1.0 - fg[..., None]) + person * fg[..., None]

        # Intentionally slightly flat, dim indoor exposure + light noise
        frame = np.clip(frame * 0.84 + 0.03 + rng.normal(0.0, 0.011, (HEIGHT, WIDTH, 3)).astype(np.float32), 0.0, 1.0)
        return cv2.cvtColor((frame * 255.0).astype(np.uint8), cv2.COLOR_RGB2BGR)

    return render


def ensure_samples(force: bool = False) -> List[Dict[str, Any]]:
    """Ensure all 3 sample WebM video clips and manifest.json exist."""
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    builders = {
        "night_neon_vlog": _build_night_neon_vlog,
        "sunset_backlit_walk": _build_sunset_backlit_walk,
        "studio_talking_head": _build_studio_talking_head,
    }
    for meta in SAMPLES_METADATA:
        sid = meta["id"]
        out_path = SAMPLES_DIR / f"{sid}.webm"
        if force or not out_path.exists() or out_path.stat().st_size < 10_000:
            _write_webm(out_path, builders[sid]())

    MANIFEST_PATH.write_text(
        json.dumps({"samples": SAMPLES_METADATA}, indent=2),
        encoding="utf-8",
    )
    return [dict(m) for m in SAMPLES_METADATA]
