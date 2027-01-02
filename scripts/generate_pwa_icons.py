"""Generate high-resolution Dark Studio (#090A0D) Lumina3D PWA & Capacitor icons + Splash Screen."""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "frontend" / "icons"
BG_COLOR = (9, 10, 13, 255)  # #090A0D


def _draw_emblem(size: int, scale_factor: float = 0.78) -> Image.Image:
    """Render supersampled 2x Lumina3D prism/aperture emblem on transparent RGBA."""
    s = size * 2
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    cx, cy = s / 2, s / 2
    r_outer = s * 0.42 * scale_factor

    # Soft ruby + indigo ambient glow backdrop
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([cx - r_outer * 1.15, cy - r_outer * 1.15, cx + r_outer * 0.55, cy + r_outer * 0.55], fill=(225, 29, 72, 110))
    gd.ellipse([cx - r_outer * 0.45, cy - r_outer * 0.45, cx + r_outer * 1.15, cy + r_outer * 1.15], fill=(79, 124, 255, 110))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=s * 0.085))
    img = Image.alpha_composite(img, glow)

    d = ImageDraw.Draw(img)
    # Rounded square glass ring
    pad = s * 0.5 - r_outer
    rad = int(r_outer * 0.46)
    d.rounded_rectangle([pad, pad, s - pad, s - pad], radius=rad, fill=(20, 23, 31, 245), outline=(255, 255, 255, 42), width=max(2, int(s * 0.008)))

    # Dual gradient-feel aperture arc segments
    ring_r = r_outer * 0.66
    bbox = [cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r]
    stroke = max(4, int(r_outer * 0.14))
    d.arc(bbox, start=140, end=325, fill=(225, 29, 72, 255), width=stroke)
    d.arc(bbox, start=-35, end=140, fill=(79, 124, 255, 255), width=stroke)

    # Crisp inner white aperture blades / diamond star
    ir = r_outer * 0.34
    pts = []
    for i in range(8):
        ang = i * (math.pi / 4.0) - math.pi / 2.0
        rr = ir if i % 2 == 0 else ir * 0.42
        pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
    d.polygon(pts, fill=(243, 244, 246, 255))

    # Central optical core dot
    cr = r_outer * 0.10
    d.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=(9, 10, 13, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def _make_icon(size: int, maskable: bool = False) -> Image.Image:
    base = Image.new("RGBA", (size, size), BG_COLOR)
    scale = 0.72 if maskable else 0.94
    emblem = _draw_emblem(size, scale_factor=scale)
    return Image.alpha_composite(base, emblem)


def _make_splash(w: int = 1242, h: int = 2688) -> Image.Image:
    base = Image.new("RGBA", (w, h), BG_COLOR)
    # Subtle radial aura behind center logo
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = w // 2, int(h * 0.46)
    gd.ellipse([cx - 380, cy - 380, cx + 220, cy + 220], fill=(225, 29, 72, 55))
    gd.ellipse([cx - 180, cy - 180, cx + 380, cy + 380], fill=(79, 124, 255, 55))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=140))
    base = Image.alpha_composite(base, glow)

    emblem = _draw_emblem(360, scale_factor=0.92)
    base.paste(emblem, (cx - 180, cy - 220), emblem)

    draw = ImageDraw.Draw(base)
    font_title = None
    font_sub = None
    for cand in ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]:
        if Path(cand).is_file():
            font_title = ImageFont.truetype(cand, 76)
            break
    for cand in ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]:
        if Path(cand).is_file():
            font_sub = ImageFont.truetype(cand, 32)
            break
    if font_title is None:
        font_title = ImageFont.load_default()
    if font_sub is None:
        font_sub = ImageFont.load_default()

    title = "Lumina3D Studio"
    tb = draw.textbbox((0, 0), title, font=font_title)
    draw.text(((w - (tb[2] - tb[0])) // 2, cy + 170), title, fill=(243, 244, 246, 255), font=font_title)

    sub = "Photo 3D • Vocal AI • Video Cinema"
    sb = draw.textbbox((0, 0), sub, font=font_sub)
    draw.text(((w - (sb[2] - sb[0])) // 2, cy + 272), sub, fill=(180, 186, 197, 255), font=font_sub)
    return base.convert("RGB")


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    outputs = {
        "icon-192.png": _make_icon(192, maskable=False),
        "icon-512.png": _make_icon(512, maskable=False),
        "icon-192-maskable.png": _make_icon(192, maskable=True),
        "icon-512-maskable.png": _make_icon(512, maskable=True),
        "apple-touch-icon.png": _make_icon(180, maskable=False),
        "favicon.png": _make_icon(64, maskable=False),
        "splash-portrait.png": _make_splash(1242, 2688),
    }
    for name, img in outputs.items():
        p = ICONS_DIR / name
        img.save(p, format="PNG", optimize=True)
        print(f"Generated {name}: {img.size[0]}x{img.size[1]} ({p.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
