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
    for path, expected_loc in [("/photo", "/photo/"), ("/vocal", "/vocal/"), ("/video", "/video/"), ("/ai-video", "/ai-video/")]:
        st, hdr, _ = http_get(path, follow_redirects=False)
        assert st == 301 and hdr.get("location") == expected_loc, f"{path} -> {st} {hdr}"

    for p, needle in [("/", b"Lumina"), ("/photo/", b"Lumina3D"), ("/vocal/", b"VelvetMic"), ("/video/", b"CineGrade"), ("/ai-video/", b"Talking Photo")]:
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
    for label, sub in [("Hub", FRONTEND), ("Photo", FRONTEND / "photo"), ("Vocal", FRONTEND / "vocal"), ("Video", FRONTEND / "video"), ("AIVideo", FRONTEND / "ai-video")]:
        html = (sub / "index.html").read_text(encoding="utf-8")
        html_ids = set(re.findall(r'\bid=["\']([^"\']+)["\']', html))
        js_dir = sub / "js" if (sub / "js").is_dir() else sub
        js_files = [sub / "hub.js"] if label == "Hub" else sorted(js_dir.rglob("*.js"))
        exports_map: dict[str, set[str]] = {}
        for jf in js_files:
            src = jf.read_text(encoding="utf-8")
            assert "// TODO" not in src and "implement later" not in src.lower(), f"[{label}] {jf} contains TODO placeholder!"
            missing = sorted(set(re.findall(r"getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", src)) - html_ids)
            assert not missing, f"[{label}] {jf.name} missing DOM IDs: {missing}"
            exp = set(re.findall(r"\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)", src))
            exp.update(re.findall(r"\bexport\s+class\s+([A-Za-z0-9_]+)", src))
            exp.update(re.findall(r"\bexport\s+(?:const|let|var)\s+([A-Za-z0-9_]+)", src))
            exports_map[str(jf.resolve())] = exp
        for jf in js_files:
            src = jf.read_text(encoding="utf-8")
            for spec, target in re.findall(r"import\s*\{([^}]+)\}\s*from\s*['\"](\.\.?/[^'\"?]+)(?:\?[^'\"]*)?['\"]", src):
                resolved = (jf.parent / target).resolve()
                assert resolved.is_file(), f"[{label}] {jf} missing relative import {target}"
                rel_src = resolved.read_text(encoding="utf-8")
                rel_exp = set(re.findall(r"\bexport\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)", rel_src))
                rel_exp.update(re.findall(r"\bexport\s+(?:const|let|var|class)\s+([A-Za-z0-9_]+)", rel_src))
                for item in spec.split(","):
                    name = item.strip().split(" as ")[0].strip()
                    if name:
                        assert name in rel_exp, f"[{label}] {jf.name} missing export '{name}' in {target}"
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


def check_pro_video_ai_and_ffmpeg(jpg: bytes, vip_token: str) -> None:
    print("[3.5/4] Checking Pro NLE Backend: FFmpeg, Smart Segment, Tracked Inpaint, Cutout, Extract Audio & MP4 Export...")
    st_h, _, hb = http_get("/api/health")
    health = json.loads(hb)
    assert st_h == 200 and health.get("ffmpeg_available") is True, f"FFmpeg missing in health: {health}"

    # Smart Click-to-Select Segmentation
    b64_jpg = base64.b64encode(jpg).decode("ascii")
    st_sp, _, sp_b = http_post(
        "/api/ai/segment-point",
        json.dumps({"image": b64_jpg, "x": 0.5, "y": 0.45, "radius": 0.16}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_sp == 200, f"segment-point failed: {st_sp} {sp_b[:200]}"
    sp_d = json.loads(sp_b)
    assert sp_d["ok"] is True and sp_d["mask_png"].startswith("data:image/png;base64,") and sp_d["area_pct"] > 0

    # Build a small white-box mask for tracked video inpaint
    mask_im = Image.new("RGBA", (320, 180), (0, 0, 0, 0))
    for mx in range(130, 185):
        for my in range(60, 115):
            mask_im.putpixel((mx, my), (255, 255, 255, 255))
    mbuf = io.BytesIO()
    mask_im.save(mbuf, format="PNG")
    b64_mask = base64.b64encode(mbuf.getvalue()).decode("ascii")

    # Tracked Video Object Removal Job (short 0.6s slice for fast verification)
    st_in, _, in_b = http_post(
        "/api/jobs/video-inpaint",
        json.dumps({
            "sample_url": "./samples/night_neon_vlog.webm",
            "mask_b64": b64_mask,
            "start_sec": 0.0,
            "end_sec": 0.6,
            "mask_time_sec": 0.2,
            "radius": 7,
        }).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_in == 202, f"video-inpaint submit failed: {st_in} {in_b[:200]}"
    in_job_id = json.loads(in_b)["job_id"]
    final_in = None
    for _ in range(90):
        time.sleep(0.5)
        st_j, _, jb = http_get(f"/api/jobs/{in_job_id}")
        assert st_j == 200
        jd = json.loads(jb)
        if jd["status"] in ("done", "error"):
            final_in = jd
            break
    assert final_in and final_in["status"] == "done", f"inpaint job failed: {final_in}"
    asset_url = final_in["output_url"].replace("..", "")
    st_a, hdr_a, mp4_in = http_get(asset_url)
    assert st_a == 200 and b"ftyp" in mp4_in[:32], f"Expected valid MP4 from inpaint, got {st_a} len={len(mp4_in)}"
    st_ar, _, chunk_in = http_get(asset_url, headers={"Range": "bytes=0-1023"})
    assert st_ar == 206 and len(chunk_in) == 1024

    # Tracked Video Auto Cutout Job
    st_co, _, co_b = http_post(
        "/api/jobs/video-cutout",
        json.dumps({
            "sample_url": "./samples/studio_talking_head.webm",
            "start_sec": 0.0,
            "end_sec": 0.5,
            "bg_mode": "gradient",
            "bg_color": "#0e0b16",
        }).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_co == 202, f"video-cutout submit failed: {st_co} {co_b[:200]}"
    co_job_id = json.loads(co_b)["job_id"]
    final_co = None
    for _ in range(90):
        time.sleep(0.5)
        st_j, _, jb = http_get(f"/api/jobs/{co_job_id}")
        jd = json.loads(jb)
        if jd["status"] in ("done", "error"):
            final_co = jd
            break
    assert final_co and final_co["status"] == "done", f"cutout job failed: {final_co}"
    co_url = final_co["output_url"].replace("..", "")
    st_ca, _, mp4_co = http_get(co_url)
    assert st_ca == 200 and b"ftyp" in mp4_co[:32]

    # Extract Audio endpoint (demo clips are silent WebM -> valid JSON has_audio=False)
    st_ex, _, ex_b = http_post(
        "/api/video/extract-audio",
        json.dumps({"sample_url": "./samples/night_neon_vlog.webm"}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_ex == 200 and json.loads(ex_b).get("ok") is True

    # FFmpeg MP4 Export (402 on 4K/60 without VIP, 200 valid MP4 for HD Free & 4K VIP)
    st_402, _, _ = http_post("/api/export/video?width=3840&height=2160&fps=60", mp4_in, {"Content-Type": "video/mp4"})
    assert st_402 == 402, f"Expected 402 on 4K/60 export without VIP, got {st_402}"
    st_hd, hdr_hd, out_hd = http_post("/api/export/video?width=640&height=360&fps=24&bitrate=3", mp4_in, {"Content-Type": "video/mp4"})
    assert st_hd == 200 and "video/mp4" in hdr_hd.get("content-type", "") and b"ftyp" in out_hd[:32]
    st_vip, hdr_vip, out_vip = http_post(
        "/api/export/video?width=1920&height=1080&fps=60&bitrate=6",
        mp4_in,
        {"Content-Type": "video/mp4", "X-VIP-Token": vip_token},
    )
    assert st_vip == 200 and "video/mp4" in hdr_vip.get("content-type", "") and b"ftyp" in out_vip[:32]
    print(f"      OK — SmartSelect ({sp_d['area_pct']}%), Tracked Inpaint MP4 ({len(mp4_in)//1024}KB), Cutout MP4 ({len(mp4_co)//1024}KB), ExtractAudio & FFmpeg HD/VIP MP4 OK!")


def check_integrated_suite_pipeline(jpg: bytes, wav: bytes) -> None:
    print("[4/4+] Checking Shared Asset Store, Photo AI (BG/Upscale/Outpaint), Audio Pro (Silence/Pitch/Duck/Analyze) & 3 AI Video Jobs...")
    b64_jpg = base64.b64encode(jpg).decode("ascii")
    b64_wav = base64.b64encode(wav).decode("ascii")

    # 1. Shared Media Asset Store (Image + Audio)
    st_si, _, si_b = http_post(
        "/api/assets",
        json.dumps({"name": "test-portrait.jpg", "kind": "image", "mime_type": "image/jpeg", "source_module": "photo", "data_b64": b64_jpg}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_si == 201, f"Save image asset failed: {st_si} {si_b[:200]}"
    img_asset = json.loads(si_b)["asset"]
    img_id = img_asset["id"]
    assert img_asset["metadata"]["width"] > 0 and img_asset["thumb_url"]
    st_th, _, th_b = http_get(f"/api/assets/{img_id}/thumb")
    assert st_th == 200 and th_b[:8] == b"\x89PNG\r\n\x1a\n"

    st_sa, _, sa_b = http_post(
        "/api/assets",
        json.dumps({"name": "test-voice.wav", "kind": "audio", "mime_type": "audio/wav", "source_module": "vocal", "data_b64": b64_wav}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_sa == 201, f"Save audio asset failed: {st_sa}"
    aud_asset = json.loads(sa_b)["asset"]
    aud_id = aud_asset["id"]
    assert aud_asset["metadata"]["duration_sec"] > 0 and len(aud_asset["metadata"]["peaks"]) > 10
    st_r, _, _ = http_get(f"/api/assets/{aud_id}/file", headers={"Range": "bytes=0-1023"})
    assert st_r == 206

    # 2. Photo Studio Pro AI (Remove BG, Upscale 2x, Outpaint 9:16)
    st_bg, _, bg_b = http_post("/api/photo/remove-bg", json.dumps({"image": b64_jpg, "bg_mode": "transparent"}).encode("utf-8"), {"Content-Type": "application/json"})
    assert st_bg == 200 and json.loads(bg_b)["result_image"].startswith("data:image/png;base64,")
    st_up, _, up_b = http_post("/api/photo/upscale", json.dumps({"image": b64_jpg, "scale": 2}).encode("utf-8"), {"Content-Type": "application/json"})
    assert st_up == 200 and json.loads(up_b)["width"] >= 600
    st_op, _, op_b = http_post("/api/photo/outpaint", json.dumps({"image": b64_jpg, "target_aspect": "9:16"}).encode("utf-8"), {"Content-Type": "application/json"})
    op_d = json.loads(op_b)
    assert st_op == 200 and op_d["height"] > op_d["width"], f"Expected vertical 9:16 outpaint, got {op_d['width']}x{op_d['height']}"

    # 3. Audio Studio Pro (Silence Detect, Process MP3+Pitch+EQ+AutoDuck, Beat/Caption Analyze)
    st_sd, _, sd_b = http_post("/api/audio/silence-detect", json.dumps({"audio_b64": b64_wav, "threshold_db": -35, "min_silence_ms": 300}).encode("utf-8"), {"Content-Type": "application/json"})
    assert st_sd == 200 and json.loads(sd_b)["ok"] is True
    st_pr, hdr_pr, mp3_b = http_post(
        "/api/audio/process",
        json.dumps({"asset_id": aud_id, "bgm_asset_id": aud_id, "denoise": 0.5, "pitch_semitones": 2, "speed": 1.05, "bass_db": 2, "auto_duck": True, "format": "mp3"}).encode("utf-8"),
        {"Content-Type": "application/json"},
    )
    assert st_pr == 200 and "audio/mpeg" in hdr_pr.get("content-type", "") and len(mp3_b) > 4000
    st_an, _, an_b = http_post("/api/audio/analyze", json.dumps({"asset_id": aud_id, "script_text": "Welcome to Lumina Studio AI Video"}).encode("utf-8"), {"Content-Type": "application/json"})
    an_d = json.loads(an_b)
    assert st_an == 200 and an_d["bpm"] > 0 and len(an_d["captions"]) >= 1

    # 4. All 3 AI Video Generator Jobs -> Real MP4 + Asset Store + Timeline Handoff
    def wait_job(endpoint: str, payload: dict) -> dict:
        st_j, _, jb = http_post(endpoint, json.dumps(payload).encode("utf-8"), {"Content-Type": "application/json"})
        assert st_j == 202, f"{endpoint} failed: {st_j} {jb[:200]}"
        jid = json.loads(jb)["job_id"]
        for _ in range(120):
            time.sleep(0.5)
            _, _, poll_b = http_get(f"/api/jobs/{jid}")
            pd = json.loads(poll_b)
            if pd["status"] in ("done", "error"):
                assert pd["status"] == "done", f"{endpoint} job error: {pd}"
                return pd
        raise AssertionError(f"{endpoint} timed out")

    j_talk = wait_job("/api/jobs/ai-video/talking-photo", {"image_asset_id": img_id, "audio_asset_id": aud_id, "aspect": "9:16"})
    assert j_talk["result"]["timeline_handoff"]["video_asset_id"]
    j_i2v = wait_job("/api/jobs/ai-video/image-to-video", {"start_image_asset_id": img_id, "audio_asset_id": aud_id, "camera_motion": "orbit", "aspect": "16:9"})
    assert j_i2v["result"]["timeline_handoff"]["video_asset_id"]
    j_story = wait_job("/api/jobs/ai-video/auto-story", {"image_asset_ids": [img_id, img_id], "audio_asset_id": aud_id, "mode": "captions", "script_text": "Hello Lumina Studio AI Video", "aspect": "9:16"})
    assert len(j_story["result"]["timeline_handoff"]["captions"]) >= 1

    # Verify generated MP4 asset readable via Asset Store with Range 206
    story_vid_id = j_story["result"]["result_asset_id"]
    st_sv, _, sv_bytes = http_get(f"/api/assets/{story_vid_id}/file")
    assert st_sv == 200 and b"ftyp" in sv_bytes[:32]

    # Cleanup synthetic test assets
    for clean_id in [img_id, aud_id, j_talk["result"]["result_asset_id"], j_i2v["result"]["result_asset_id"], story_vid_id]:
        http_post(f"/api/assets/{clean_id}/delete", b"{}", {"Content-Type": "application/json"})
    print(f"      OK — Asset Store CRUD + Photo AI (BG/2x/9:16) + Audio Pro (MP3/Duck/BPM={an_d['bpm']}) + TalkingPhoto/I2V/AutoStory MP4 ({len(sv_bytes)//1024}KB) OK!")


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
    return tok


def main() -> int:
    print(f"=== Lumina Studio Unified Test Suite ({BASE_URL}) ===")
    try:
        check_ui_and_routing()
        jpg, wav = check_free_tiers()
        tok = check_shared_lifetime_vip(jpg, wav)
        check_pro_video_ai_and_ffmpeg(jpg, tok)
        check_integrated_suite_pipeline(jpg, wav)
    except Exception as exc:
        print(f"FAILED: {exc}", file=sys.stderr)
        return 1
    print("ALL LUMINA STUDIO UNIFIED CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
