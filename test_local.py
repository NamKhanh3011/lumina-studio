"""Unified local zero-token test suite for Lumina Studio (Port 8080)."""

from __future__ import annotations

import base64
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path

import numpy as np
from PIL import Image

BASE_URL = "http://127.0.0.1:8080"
ROOT = Path(__file__).resolve().parent
FRONTEND = ROOT / "frontend"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def http_get(path: str, follow_redirects: bool = True, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], bytes]:
    opener = urllib.request.build_opener() if follow_redirects else urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(BASE_URL + path, headers=headers or {})
    try:
        with opener.open(req, timeout=15) as r:
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read()
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()


def http_post(path: str, data: bytes, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(BASE_URL + path, data=data, headers=headers or {}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read()
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()


def check_ui_and_routing() -> None:
    print("[1/4] Checking Hub, /photo/, /vocal/, /video/, redirects, PWA & ES6/DOM integrity...")
    for path, expected_loc in [("/photo", "/photo/"), ("/vocal", "/vocal/"), ("/video", "/video/")]:
        st, hdr, _ = http_get(path, follow_redirects=False)
        assert st == 301 and hdr.get("location") == expected_loc, f"{path} -> {st} {hdr}"

    for p, needle in [("/", b"Lumina"), ("/photo/", b"Lumina3D"), ("/vocal/", b"VelvetMic"), ("/video/", b"CineGrade")]:
        st, hdr, body = http_get(p)
        assert st == 200 and needle in body, f"{p} failed ({st})"
        assert b'id="lang-select"' in body, f"{p} missing #lang-select"
        if p == "/":
            for hid in [b"view-home", b"view-discover", b"view-collage", b"view-me", b"collage-canvas", b"discover-grid", b"btn-collage-save", b"collage-photo-tray", b"select-collage-filter", b"select-collage-format", b"btn-collage-shuffle", b"sl-collage-pad"]:
                assert hid in body, f"Hub / missing {hid}"
        if p == "/photo/":
            for mid in [b"btn-magic-sharpen", b"btn-magic-beauty", b"btn-magic-erase", b"btn-magic-outfit"]:
                assert mid in body, f"/photo/ missing {mid}"
            for old in [b"btn-ocr-scan", b"btn-pixel-loupe", b"btn-safe-grid"]:
                assert old not in body, f"/photo/ still has {old}"
        if p == "/video/":
            for mid in [b"btn-magic-sharpen", b"btn-magic-beauty", b"btn-magic-auto"]:
                assert mid in body, f"/video/ missing {mid}"
            for old in [b"btn-ocr-scan", b"btn-pixel-loupe", b"btn-safe-grid"]:
                assert old not in body, f"/video/ still has {old}"

    for p, ct in [("/manifest.webmanifest", "manifest+json"), ("/sw.js", "javascript"), ("/icons/icon-192.png", "image/png")]:
        st, hdr, data = http_get(p)
        assert st == 200 and ct in hdr.get("content-type", "") and len(data) > 200

    # Validate DOM IDs & ES6 imports across all 4 UIs
    for label, sub in [("Hub", FRONTEND), ("Photo", FRONTEND / "photo"), ("Vocal", FRONTEND / "vocal"), ("Video", FRONTEND / "video")]:
        html = (sub / "index.html").read_text(encoding="utf-8")
        html_ids = set(re.findall(r'\bid=["\']([^"\']+)["\']', html))
        js_dir = sub / "js" if (sub / "js").is_dir() else sub
        js_files = [sub / "hub.js"] if label == "Hub" else sorted(js_dir.glob("*.js"))
        exports_map: dict[str, set[str]] = {}
        for jf in js_files:
            src = jf.read_text(encoding="utf-8")
            missing = sorted(set(re.findall(r"getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", src)) - html_ids)
            assert not missing, f"[{label}] {jf.name} missing DOM IDs: {missing}"
            exp = set(re.findall(r"\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)", src))
            exp.update(re.findall(r"\bexport\s+class\s+([A-Za-z0-9_]+)", src))
            exp.update(re.findall(r"\bexport\s+(?:const|let|var)\s+([A-Za-z0-9_]+)", src))
            exports_map[jf.name] = exp
        for jf in js_files:
            src = jf.read_text(encoding="utf-8")
            for spec, target in re.findall(r"import\s*\{([^}]+)\}\s*from\s*['\"]\./([^'\"?]+)(?:\?[^'\"]*)?['\"]", src):
                if "/" in target:
                    resolved = (jf.parent / target).resolve()
                    assert resolved.is_file(), f"[{label}] {jf.name} missing relative import ./{target}"
                    rel_src = resolved.read_text(encoding="utf-8")
                    rel_exp = set(re.findall(r"\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)", rel_src))
                    rel_exp.update(re.findall(r"\bexport\s+(?:const|let|var|class)\s+([A-Za-z0-9_]+)", rel_src))
                    for item in spec.split(","):
                        name = item.strip().split(" as ")[0].strip()
                        if name:
                            assert name in rel_exp, f"[{label}] {jf.name} missing export '{name}' in ./{target}"
                    continue
                assert target in exports_map, f"[{label}] {jf.name} missing import target {target}"
                for item in spec.split(","):
                    name = item.strip().split(" as ")[0].strip()
                    if name:
                        assert name in exports_map[target], f"[{label}] {jf.name} missing export '{name}' in {target}"
            for spec, rel_path in re.findall(r"import\s*\{([^}]+)\}\s*from\s*['\"](\.\./\.\./[^'\"?]+)(?:\?[^'\"]*)?['\"]", src):
                resolved = (jf.parent / rel_path).resolve()
                assert resolved.is_file(), f"[{label}] {jf.name} missing shared import {rel_path}"
                shared_src = resolved.read_text(encoding="utf-8")
                shared_exp = set(re.findall(r"\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)", shared_src))
                shared_exp.update(re.findall(r"\bexport\s+(?:const|let|var|class)\s+([A-Za-z0-9_]+)", shared_src))
                for item in spec.split(","):
                    name = item.strip().split(" as ")[0].strip()
                    if name:
                        assert name in shared_exp, f"[{label}] {jf.name} missing shared export '{name}' in {rel_path}"
    st_sp, _, sp_b = http_get("/shared/presets.js")
    assert st_sp == 200 and b"VIRAL_PRESETS" in sp_b and b"SOCIAL_TEMPLATES" in sp_b
    st_i18n, _, i18n_b = http_get("/shared/i18n.js")
    assert st_i18n == 200
    for code in [b"en", b"de", b"fr", b"es", b"vi", b"ja", b"ko", b"zh", b"pt", b"it"]:
        assert (b"code: '" + code + b"'") in i18n_b, f"Missing language code: {code}"
    print("      OK — Hub, Photo, Vocal, Video, 10-language i18n, shared presets, redirects, PWA, DOM IDs & ES6 imports all valid.")


def check_free_tiers() -> tuple[bytes, bytes]:
    print("[2/4] Checking Free Photo HD & Free Vocal 16-bit WAV...")
    st, _, b = http_get("/api/photo/samples")
    p_samples = json.loads(b)["samples"]
    assert len(p_samples) == 3
    st, _, jpg = http_get("/photo/samples/backlit_portrait.jpg")
    assert st == 200 and len(jpg) > 50_000

    st, _, dm_b = http_post("/api/analyze-depth", jpg, {"Content-Type": "image/jpeg"})
    assert st == 200
    dm = json.loads(dm_b)
    assert dm["depth_map"].startswith("data:image/png;base64,") and dm["normal_map"].startswith("data:image/png;base64,")

    st, _, free_jpg = http_post("/api/free-enhance?shadow_lift=0.75", jpg, {"Content-Type": "image/jpeg"})
    assert st == 200
    in_l = np.asarray(Image.open(io.BytesIO(jpg)).convert("L"), dtype=np.float32)
    out_l = np.asarray(Image.open(io.BytesIO(free_jpg)).convert("L"), dtype=np.float32)
    mask = in_l < 60
    assert out_l[mask].mean() > in_l[mask].mean() + 10

    st, _, b = http_get("/api/vocal/samples")
    v_samples = json.loads(b)["samples"]
    assert len(v_samples) == 3
    st, _, wav = http_get("/vocal/samples/bedroom_indie.wav")
    assert st == 200 and len(wav) > 100_000

    st, hdr, free_wav = http_post("/api/denoise?noise_clean=0.85", wav, {"Content-Type": "audio/wav"})
    assert st == 200 and hdr.get("x-audio-format") == "16bit-mono"
    with wave.open(io.BytesIO(free_wav), "rb") as wf:
        assert wf.getnchannels() == 1 and wf.getsampwidth() == 2

    # Video Cinema samples & Range streaming
    st, _, vb = http_get("/api/video/samples")
    vid_samples = json.loads(vb)["samples"]
    assert len(vid_samples) == 3, f"Expected 3 video samples, got {len(vid_samples)}"
    st_v, hdr_v, webm_full = http_get("/video/samples/night_neon_vlog.webm")
    assert st_v == 200 and "video/webm" in hdr_v.get("content-type", "") and len(webm_full) > 20_000
    st_r, hdr_r, webm_chunk = http_get("/video/samples/night_neon_vlog.webm", headers={"Range": "bytes=0-4095"})
    assert st_r == 206 and len(webm_chunk) == 4096 and hdr_r.get("content-range", "").startswith("bytes 0-4095/")

    # OCR scan, AI Face Restore, social aspect crop, MP targeting & PNG/WebP format exports
    st_ocr, _, ocr_b = http_post("/api/ocr-scan", jpg, {"Content-Type": "image/jpeg"})
    assert st_ocr == 200
    ocr_d = json.loads(ocr_b)
    assert ocr_d["ok"] is True and ocr_d["megapixels"] > 0 and "sharpness_score" in ocr_d and isinstance(ocr_d["zones"], list)

    b64_jpg = base64.b64encode(jpg).decode("ascii")
    st_fr, _, fr_b = http_post(
        "/api/face-restore",
        json.dumps({"ai_image": b64_jpg, "ref_face_image": b64_jpg, "blend_strength": 0.9, "color_match": 0.8}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_fr == 200
    fr_d = json.loads(fr_b)
    assert fr_d["ok"] is True and fr_d["restored_image"].startswith("data:image/jpeg;base64,")

    # Creator Magic Tools: Beauty & Rosy Blush, Magic Object Eraser, Outfit Studio
    st_bt, _, bt_b = http_post(
        "/api/beauty-retouch",
        json.dumps({"image": b64_jpg, "blush": 0.7, "blush_shade": "rose", "lip_tint": 0.5, "skin_smooth": 0.6}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_bt == 200
    bt_d = json.loads(bt_b)
    assert bt_d["ok"] is True and bt_d["result_image"].startswith("data:image/jpeg;base64,")

    mask_im = Image.new("RGBA", (320, 240), (0, 0, 0, 0))
    for mx in range(120, 175):
        for my in range(90, 145):
            mask_im.putpixel((mx, my), (255, 255, 255, 255))
    mask_buf = io.BytesIO()
    mask_im.save(mask_buf, format="PNG")
    b64_mask = base64.b64encode(mask_buf.getvalue()).decode("ascii")
    st_me, _, me_b = http_post(
        "/api/magic-erase",
        json.dumps({"image": b64_jpg, "mask": b64_mask, "radius": 8}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_me == 200
    me_d = json.loads(me_b)
    assert me_d["ok"] is True and me_d["erased_pixels"] > 0 and me_d["result_image"].startswith("data:image/jpeg;base64,")

    st_of, _, of_b = http_post(
        "/api/outfit-change",
        json.dumps({"image": b64_jpg, "outfit_style": "crimson_gala", "fabric_finish": "satin", "strength": 0.88}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_of == 200
    of_d = json.loads(of_b)
    assert of_d["ok"] is True and of_d["result_image"].startswith("data:image/jpeg;base64,")

    st_png, hdr_png, png_b = http_post(
        "/api/free-enhance?format=png&aspect=ig_post_4x5&target_mp=1.5&ocr_crisp=0.7&frame_style=ig_minimal",
        jpg,
        {"Content-Type": "image/jpeg"},
    )
    assert st_png == 200 and "image/png" in hdr_png.get("content-type", "") and png_b[:8] == b"\x89PNG\r\n\x1a\n"

    st_wp, hdr_wp, wp_b = http_post(
        "/api/free-enhance?format=webp&aspect=ig_square_1x1&custom_w=1080&custom_h=1080",
        jpg,
        {"Content-Type": "image/jpeg"},
    )
    assert st_wp == 200 and "image/webp" in hdr_wp.get("content-type", "")
    im_wp = Image.open(io.BytesIO(wp_b))
    assert im_wp.size == (1080, 1080), f"Expected 1080x1080 WebP, got {im_wp.size}"

    print(f"      OK — Free photo shadow {in_l[mask].mean():.1f}->{out_l[mask].mean():.1f}; OCR ({ocr_d['sharpness_score']}/100); Face Restore; IG PNG+WebP 1080x1080; Free vocal; 3 WebM + Range 206 OK.")
    return jpg, wav


def check_shared_lifetime_vip(jpg: bytes, wav: bytes) -> None:
    print("[3/4] Checking 402 paywall on ALL 3 tools & single shared $1.99 Lifetime VIP unlock...")
    st_b, _, sb_raw = http_get("/api/stats")
    sb = json.loads(sb_raw)

    st1, _, _ = http_post("/api/vip-render-4k?light_color=golden_hour", jpg, {"Content-Type": "image/jpeg"})
    st2, _, _ = http_post("/api/vip-master?preset=studio_u87", wav, {"Content-Type": "audio/wav"})
    st3, _, _ = http_post("/api/video/authorize-export", b'{"module":"video"}', {"Content-Type": "application/json"})
    assert st1 == 402 and st2 == 402 and st3 == 402, f"Expected 402/402/402, got {st1}/{st2}/{st3}"

    st, _, co = http_post(
        "/api/checkout",
        json.dumps({"email": "allaccess@luminastudio.app", "mode": "sandbox"}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st == 200
    co_data = json.loads(co)
    tok = co_data["pass_token"]
    assert co_data["remaining_seconds"] > 100_000_000, "Expected Lifetime expiration!"

    st, _, vp = http_get(f"/api/verify-pass?token={tok}")
    assert st == 200 and json.loads(vp)["valid"] is True

    # SAME SINGLE TOKEN unlocks Photo 4K + Vocal 24-bit Stereo + Video Cinema 4K!
    t0 = time.perf_counter()
    st_p, _, vip_jpg = http_post(
        "/api/vip-render-4k?light_color=golden_hour&bokeh_blur=0.75&film_lut=portra_400",
        jpg,
        {"Content-Type": "image/jpeg", "X-VIP-Token": tok},
    )
    assert st_p == 200
    im = Image.open(io.BytesIO(vip_jpg))
    assert max(im.size) == 3840
    dt_p = time.perf_counter() - t0

    t0 = time.perf_counter()
    st_v, _, vip_wav = http_post(
        "/api/vip-master?preset=studio_u87&pitch_polish=0.8",
        wav,
        {"Content-Type": "audio/wav", "X-VIP-Token": tok},
    )
    assert st_v == 200
    with wave.open(io.BytesIO(vip_wav), "rb") as wf:
        assert wf.getnchannels() == 2 and wf.getsampwidth() == 3
    dt_v = time.perf_counter() - t0

    st_vid, _, vid_auth = http_post(
        "/api/video/authorize-export",
        b'{"module":"video"}',
        {"Content-Type": "application/json", "X-VIP-Token": tok},
    )
    assert st_vid == 200 and json.loads(vid_auth).get("authorized") is True

    # Verify VIP custom 12 MP PNG YouTube export
    st_12, hdr_12, png12 = http_post(
        "/api/vip-render-4k?format=png&target_mp=12&aspect=yt_16x9",
        jpg,
        {"Content-Type": "image/jpeg", "X-VIP-Token": tok},
    )
    assert st_12 == 200 and "image/png" in hdr_12.get("content-type", "")
    mp12 = float(hdr_12.get("x-output-megapixels", "0"))
    assert mp12 >= 11.5, f"Expected ~12 MP export, got {mp12} MP"

    st_a, _, sa_raw = http_get("/api/stats")
    sa = json.loads(sa_raw)
    assert sa["total_passes"] == sb["total_passes"] + 1
    assert sa["revenue_usd"] >= sb["revenue_usd"] + 1.99
    assert sa["total_vip_exports"] == sb["total_vip_exports"] + 4
    print(f"      OK — 1 Lifetime token unlocked Photo 4K ({im.size[0]}x{im.size[1]}, {dt_p:.2f}s), 12MP PNG ({mp12} MP), Vocal 24-bit ({dt_v:.2f}s) & Video 4K!")
    print(f"[4/4] Stats OK: passes={sa['total_passes']}, revenue=${sa['revenue_usd']:.2f}, vip_exports={sa['total_vip_exports']}")


def main() -> int:
    print(f"=== Lumina Studio Unified Test Suite ({BASE_URL}) ===")
    try:
        check_ui_and_routing()
        jpg, wav = check_free_tiers()
        check_shared_lifetime_vip(jpg, wav)
    except Exception as exc:
        print(f"FAILED: {exc}", file=sys.stderr)
        return 1
    print("ALL LUMINA STUDIO UNIFIED CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
