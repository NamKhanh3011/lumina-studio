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
                assert target in exports_map, f"[{label}] {jf.name} missing import target {target}"
                for item in spec.split(","):
                    name = item.strip().split(" as ")[0].strip()
                    if name:
                        assert name in exports_map[target], f"[{label}] {jf.name} missing export '{name}' in {target}"
    print("      OK — Hub, Photo, Vocal, Video, redirects, PWA, DOM IDs & ES6 imports all valid.")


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

    print(f"      OK — Free photo shadow {in_l[mask].mean():.1f}->{out_l[mask].mean():.1f}; Free vocal 16-bit mono; 3 WebM clips + Range 206 OK.")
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

    st_a, _, sa_raw = http_get("/api/stats")
    sa = json.loads(sa_raw)
    assert sa["total_passes"] == sb["total_passes"] + 1
    assert sa["revenue_usd"] >= sb["revenue_usd"] + 1.99
    assert sa["total_vip_exports"] == sb["total_vip_exports"] + 3
    print(f"      OK — 1 Lifetime token unlocked Photo 4K ({im.size[0]}x{im.size[1]}, {dt_p:.2f}s), Vocal 24-bit ({dt_v:.2f}s) & Video 4K!")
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
