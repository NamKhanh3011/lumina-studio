"""Comprehensive Automated QA & Regression Audit for Lumina Studio 3.0."""

from __future__ import annotations

import base64
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
FRONTEND = ROOT / "frontend"
BASE = "http://127.0.0.1:8080"


def req(method: str, path: str, body: bytes | None = None, headers: dict[str, str] | None = None, timeout: int = 45):
    url = BASE + path
    h = {"User-Agent": "LuminaQA/3.0"}
    if headers:
        h.update(headers)
    r = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.status, dict(resp.headers.items()), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers.items()), e.read()


def check_static_audit() -> list[str]:
    issues: list[str] = []
    banned_ids = ["btn-ocr-scan", "btn-pixel-loupe", "btn-safe-grid"]
    todo_pat = re.compile(r"//\s*(TODO|FIXME|implement later)", re.IGNORECASE)
    import_pat = re.compile(r"""import\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]""")

    shared_js = "\n".join(p.read_text(encoding="utf-8", errors="ignore") for p in (FRONTEND / "shared").glob("*.js"))

    apps = {
        "hub": FRONTEND / "index.html",
        "photo": FRONTEND / "photo" / "index.html",
        "vocal": FRONTEND / "vocal" / "index.html",
        "video": FRONTEND / "video" / "index.html",
        "ai-video": FRONTEND / "ai-video" / "index.html",
        "deconstruct": FRONTEND / "deconstruct" / "index.html",
    }

    for name, html_path in apps.items():
        html = html_path.read_text(encoding="utf-8", errors="ignore")
        for bid in banned_ids:
            if f'id="{bid}"' in html:
                issues.append(f"[{name}] Banned legacy ID present: {bid}")

        js_files = list(html_path.parent.rglob("*.js"))
        all_js = shared_js + "\n" + "\n".join(p.read_text(encoding="utf-8", errors="ignore") for p in js_files)

        # Check interactive IDs are referenced in JS or handled by label/form
        for m in re.finditer(r'<(button|select|textarea)\b[^>]*\bid="([^"]+)"', html):
            el_id = m.group(2)
            if el_id not in all_js:
                issues.append(f"[{name}] Unreferenced control ID: {el_id}")

        # Check JS imports resolve on disk & zero TODOs
        for jf in js_files:
            txt = jf.read_text(encoding="utf-8", errors="ignore")
            for tm in todo_pat.finditer(txt):
                issues.append(f"[{name}] TODO marker in {jf.name}: {tm.group(0)}")
            for im in import_pat.finditer(txt):
                rel = im.group(1).split("?", 1)[0]
                target = (jf.parent / rel).resolve()
                if not target.is_file():
                    issues.append(f"[{name}] Broken import in {jf.relative_to(FRONTEND)}: {rel}")

    return issues


def main() -> int:
    print("=== 1. STATIC CODE, IMPORT & CONTROL AUDIT ===")
    static_issues = check_static_audit()
    if static_issues:
        for i in static_issues:
            print("FAIL:", i)
        return 1
    print("PASS: 0 dead controls, 0 broken ES6 imports, 0 TODOs, 0 banned IDs across all 5 apps!")

    print("\n=== 2. HEALTH & FLAGSHIP DEMO SHOWCASE SEED ===")
    st, _, body = req("GET", "/api/health")
    assert st == 200, f"/api/health returned {st}"
    health = json.loads(body)
    assert health["ok"] and health["ffmpeg_available"], f"Unhealthy: {health}"
    print(f"PASS: /api/health v={health['studio_version']} ffmpeg={health['ffmpeg_available']}")

    st, _, body = req("GET", "/api/demo/showcase", timeout=90)
    assert st == 200, f"/api/demo/showcase returned {st}: {body[:300]}"
    sc = json.loads(body)
    assert sc["ok"] and sc["demo"]["video_id"] and sc["demo"]["voice_id"] and sc["demo"]["bgm_id"]
    job = sc["job"]
    assert job["job_id"] == "demo-flagship-story" and job["status"] == "done"
    handoff = job["result"]["timeline_handoff"]
    assert handoff["video_asset_id"] and handoff["audio_asset_id"] and len(handoff["captions"]) >= 1
    print(f"PASS: Demo Showcase seeded ({len(sc['assets'])} assets, job={job['job_id']}, captions={len(handoff['captions'])})")

    # Verify /api/jobs & Range 206 playback on showcase MP4
    st, _, body = req("GET", "/api/jobs")
    assert st == 200 and any(j["job_id"] == "demo-flagship-story" for j in json.loads(body)["jobs"])
    st, hdrs, mp4_chunk = req("GET", "/api/jobs/assets/demo_showcase_story.mp4", headers={"Range": "bytes=0-4095"})
    assert st == 206 and len(mp4_chunk) == 4096, f"Range check failed: {st}, len={len(mp4_chunk)}"
    print(f"PASS: /api/jobs & demo_showcase_story.mp4 Range 206 verified ({hdrs.get('Content-Range', hdrs.get('content-range'))})")

    print("\n=== 3. AUDIO DEMO: SILENCE REMOVAL & AUTO-DUCKING ===")
    st, _, v_wav = req("GET", "/vocal/samples/demo_voice_with_pauses.wav")
    assert st == 200 and len(v_wav) > 10_000, f"Voice demo missing: {st}"
    st, _, b_wav = req("GET", "/vocal/samples/demo_lofi_beat.wav")
    assert st == 200 and len(b_wav) > 10_000, f"Beat demo missing: {st}"

    v_b64 = "data:audio/wav;base64," + base64.b64encode(v_wav).decode("ascii")
    b_b64 = "data:audio/wav;base64," + base64.b64encode(b_wav).decode("ascii")
    st, _, body = req("POST", "/api/audio/silence-detect", json.dumps({"audio_b64": v_b64, "threshold_db": -35, "min_silence_ms": 400}).encode(), {"Content-Type": "application/json"})
    assert st == 200, f"silence-detect failed: {st} {body}"
    sil = json.loads(body)
    assert len(sil["silences"]) >= 2 and sil["removed_sec"] >= 0.8, f"Expected >=2 pauses cut: {sil}"
    print(f"PASS: Silence detect found {len(sil['silences'])} pauses, cuts {sil['removed_sec']}s ({sil['original_duration']}s -> {sil['trimmed_duration']}s)")

    st, hdrs, mp3_out = req("POST", "/api/audio/process", json.dumps({
        "audio_b64": v_b64, "bgm_b64": b_b64, "auto_duck": True, "keep_segments": sil["keep_segments"], "format": "mp3",
    }).encode(), {"Content-Type": "application/json"})
    assert st == 200 and len(mp3_out) > 4000, f"Auto-duck MP3 failed: {st}"
    print(f"PASS: Auto-Ducking + Silence Trim MP3 generated ({len(mp3_out)} bytes, dur={hdrs.get('X-Audio-Duration', hdrs.get('x-audio-duration'))}s)")

    print("\n=== 4. PHOTO AI OPS & EDGE-CASE HARDENING ===")
    st, _, jpg = req("GET", "/photo/samples/backlit_portrait.jpg")
    assert st == 200 and len(jpg) > 5000
    jpg_b64 = "data:image/jpeg;base64," + base64.b64encode(jpg).decode("ascii")
    for ep, extra in [
        ("/api/photo/remove-bg", {"bg_mode": "transparent"}),
        ("/api/photo/upscale", {"scale": 2}),
        ("/api/photo/outpaint", {"target_aspect": "9:16"}),
    ]:
        st, _, body = req("POST", ep, json.dumps({"image": jpg_b64, **extra}).encode(), {"Content-Type": "application/json"})
        assert st == 200 and json.loads(body).get("result_image", "").startswith("data:image/"), f"{ep} failed: {st}"
        print(f"PASS: {ep}")

    # Edge cases: corrupt base64 -> 400, bad JSON -> 400, missing asset/job -> 404, 4K VIP without token -> 402
    st, _, _ = req("POST", "/api/photo/upscale", json.dumps({"image": "!!!not-base64!!!"}).encode(), {"Content-Type": "application/json"})
    assert st == 400, f"Corrupt base64 image should be 400, got {st}"
    st, _, _ = req("POST", "/api/audio/silence-detect", json.dumps({"audio_b64": "!!!bad!!!"}).encode(), {"Content-Type": "application/json"})
    assert st == 400, f"Corrupt base64 audio should be 400, got {st}"
    st, _, _ = req("POST", "/api/photo/upscale", b"{broken json", {"Content-Type": "application/json"})
    assert st == 400, f"Malformed JSON should be 400, got {st}"
    st, _, _ = req("GET", "/api/assets/nonexistent_id")
    assert st == 404, f"Missing asset should be 404, got {st}"
    st, _, _ = req("GET", "/api/jobs/nonexistent_job")
    assert st == 404, f"Missing job should be 404, got {st}"
    st, _, _ = req("POST", "/api/vip-render-4k", jpg, {"Content-Type": "image/jpeg"})
    assert st == 402, f"Unauthenticated VIP 4K should be 402, got {st}"
    print("PASS: All edge cases verified (400 corrupt b64/JSON, 404 missing asset/job, 402 VIP gate)!")

    print("\n=== 5. ALL 5 HTML APPS SERVED 200 OK & TYPOGRAPHY SYSTEM ===")
    typo_css = FRONTEND / "shared" / "typography.css"
    assert typo_css.is_file(), "Missing shared/typography.css"
    typo_txt = typo_css.read_text(encoding="utf-8")
    for tok in [".type-brand", ".type-section", ".type-nav", ".type-label", ".type-body", ".type-badge", ".type-mono-num"]:
        assert tok in typo_txt, f"Missing token {tok} in typography.css"
    for css_f in sorted(FRONTEND.rglob("*.css")):
        ct = css_f.read_text(encoding="utf-8")
        assert not re.search(r"font-size\s*:\s*\d+\.\d+px", ct), f"Fractional font-size in {css_f}"
        assert not re.search(r"font-weight\s*:\s*300\b", ct), f"font-weight 300 in {css_f}"
    for route in ["/", "/photo/", "/vocal/", "/video/", "/ai-video/", "/deconstruct/"]:
        st, _, html = req("GET", route)
        assert st == 200 and len(html) > 1000, f"{route} failed: {st}"
        ht = html.decode("utf-8", errors="ignore")
        assert "Be+Vietnam+Pro" in ht and "JetBrains+Mono" in ht and "typography.css" in ht, f"{route} missing typography links"
        print(f"PASS: {route} ({len(html)} bytes)")
    st, _, tc_body = req("GET", "/shared/typography.css")
    assert st == 200 and len(tc_body) > 1000
    print(f"PASS: /shared/typography.css ({len(tc_body)} bytes) — strict 2-font & 7-token scale verified!")

    print("\n=== 6. YOUTUBE & VIDEO LAYER DECONSTRUCTOR + REMIX VAULT ===")
    st, _, body = req("GET", "/api/deconstruct/sample", timeout=90)
    assert st == 200, f"deconstruct/sample failed: {st} {body[:240]}"
    ds = json.loads(body)
    assert ds["ok"] and len(ds["scenes"]) == 4 and len(ds["stems"]) == 4
    assert ds["visual_layers"]["cutout_image"].startswith("data:image/png")
    assert ds["visual_layers"]["clean_bg_image"].startswith("data:image/jpeg")
    assert len(ds["visual_layers"]["color_preset"]["palette"]) == 5
    print(f"PASS: /api/deconstruct/sample (4 scenes, 4 stems, cutout+cleanBG+5-color LUT, bpm={ds['bpm']})")

    # Test YouTube adapter (never 500s; returns metadata + clear fallback guidance)
    st, _, body = req("POST", "/api/deconstruct/youtube", json.dumps({"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "mode": "deep"}).encode(), {"Content-Type": "application/json"})
    assert st in (200, 202), f"youtube adapter failed: {st} {body[:240]}"
    yt = json.loads(body)
    assert yt["ok"] and yt["video_id"] == "dQw4w9WgXcQ" and yt["metadata"]["title"]
    print(f"PASS: /api/deconstruct/youtube status={yt['status']} title='{yt['metadata']['title'][:40]}'")

    # Test real MP4 upload analysis job
    st, _, sample_mp4 = req("GET", "/api/jobs/assets/demo_showcase_story.mp4")
    assert st == 200 and len(sample_mp4) > 10_000
    mp4_b64 = "data:video/mp4;base64," + base64.b64encode(sample_mp4).decode("ascii")
    st, _, body = req("POST", "/api/deconstruct/analyze", json.dumps({"video_b64": mp4_b64, "title": "QA Test MP4", "mode": "deep"}).encode(), {"Content-Type": "application/json"})
    assert st == 202, f"analyze submit failed: {st}"
    jid = json.loads(body)["job_id"]
    jres = None
    for _ in range(90):
        import time as _t
        _t.sleep(0.5)
        st2, _, jb = req("GET", f"/api/jobs/{jid}")
        jd = json.loads(jb)
        if jd["status"] == "done":
            jres = jd["result"]
            break
        if jd["status"] == "error":
            raise AssertionError(f"deconstruct job error: {jd.get('error')}")
    assert jres and len(jres["scenes"]) >= 2 and len(jres["stems"]) == 4
    print(f"PASS: /api/deconstruct/analyze job={jid} ({len(jres['scenes'])} scenes, {len(jres['stems'])} stems)")

    # Test visual-layers direct endpoint
    st, _, body = req("POST", "/api/deconstruct/visual-layers", json.dumps({"image": jpg_b64}).encode(), {"Content-Type": "application/json"})
    assert st == 200 and len(json.loads(body)["color_preset"]["palette"]) == 5
    print("PASS: /api/deconstruct/visual-layers")

    # Test Vault CRUD (Motion Clip, Audio Stem, Color Preset)
    created_ids = []
    for cat, nm in [("motion_clips", "QA Clip"), ("music_stems", "QA Stem"), ("color_presets", "QA LUT")]:
        st, _, vb = req("POST", "/api/vault", json.dumps({"category": cat, "name": nm, "tags": ["qa"], "payload": {"k": cat}}).encode(), {"Content-Type": "application/json"})
        assert st == 201, f"vault save failed: {st}"
        created_ids.append(json.loads(vb)["item"]["id"])
    st, _, vb = req("GET", "/api/vault")
    assert st == 200 and all(any(i["id"] == cid for i in json.loads(vb)["items"]) for cid in created_ids)
    for cid in created_ids:
        st, _, _ = req("DELETE", f"/api/vault/{cid}")
        assert st == 200
    print("PASS: /api/vault CRUD (3 categories created, listed & cleaned up)")

    # Test Remix Handoff round-trip
    st, _, hb = req("POST", "/api/deconstruct/remix-handoff", json.dumps({"title": "QA Remix", "scenes": ds["scenes"], "stems": ds["stems"], "captions": ds["captions"]}).encode(), {"Content-Type": "application/json"})
    assert st == 201
    hid = json.loads(hb)["id"]
    st, _, hb2 = req("GET", f"/api/deconstruct/remix-handoff/{hid}")
    assert st == 200 and json.loads(hb2)["payload"]["title"] == "QA Remix"
    print(f"PASS: /api/deconstruct/remix-handoff/{hid}")

    print("\n=== 7. PHASE 1 PWA FOUNDATION & SMART INSTALL APP ===")
    from PIL import Image as _PILImage
    expected_icons = {
        "icon-192.png": (192, 192),
        "icon-512.png": (512, 512),
        "icon-192-maskable.png": (192, 192),
        "icon-512-maskable.png": (512, 512),
        "apple-touch-icon.png": (180, 180),
        "favicon.png": (64, 64),
        "splash-portrait.png": (1242, 2688),
    }
    for fname, dims in expected_icons.items():
        ip = FRONTEND / "icons" / fname
        assert ip.is_file(), f"Missing icon {fname}"
        with _PILImage.open(ip) as im:
            assert im.size == dims, f"{fname} size {im.size} != {dims}"
    print(f"PASS: All {len(expected_icons)} icons & splash screen PNGs valid!")

    st, _, m_raw = req("GET", "/manifest.webmanifest")
    assert st == 200
    mf = json.loads(m_raw)
    assert mf["display"] == "standalone" and mf["theme_color"] == "#090A0D"
    assert any(i.get("purpose") == "maskable" for i in mf["icons"])
    assert len(mf.get("shortcuts", [])) >= 3
    print(f"PASS: manifest.webmanifest ({len(mf['icons'])} icons, {len(mf['shortcuts'])} shortcuts)")

    st, _, ac_raw = req("GET", "/api/app-config")
    assert st == 200
    ac = json.loads(ac_raw)
    assert ac["ok"] and ac["env_var_name"] == "VITE_APK_DOWNLOAD_URL"
    print(f"PASS: /api/app-config v={ac['apk_version']} size={ac['apk_size_mb']}MB url_set={bool(ac['apk_download_url'])}")

    for route in ["/", "/photo/", "/vocal/", "/video/", "/ai-video/", "/deconstruct/"]:
        st, _, html = req("GET", route)
        ht = html.decode("utf-8", errors="ignore")
        assert "install-app.js" in ht and "install-app.css" in ht, f"{route} missing install-app module"
    print("PASS: All 6 HTML routes include unified install-app.js + install-app.css!")

    print("\nALL QA VERIFICATION CHECKS PASSED!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
