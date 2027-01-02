"""Unified HTTP API & static file handler for Lumina Studio (Photo 3D + Vocal AI)."""

from __future__ import annotations

import base64
import hmac
import json
import mimetypes
import os
import re
import tempfile
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from . import (
    ai_adapters,
    asset_store,
    audio_pro_engine,
    billing_db,
    deconstruct_engine,
    demo_showcase,
    dsp_engine,
    job_manager,
    photo_ai_ops,
    photo_samples,
    vault_db,
    video_exporter,
    video_gen_adapters,
    video_samples,
    vision_engine,
    vocal_samples,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = (PROJECT_ROOT / "frontend").resolve()
MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB safety cap
MAX_VIDEO_UPLOAD_BYTES = 120 * 1024 * 1024  # 120 MB video upload/export cap

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".webm": "video/webm",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
}


def _parse_float(params: dict[str, list[str]], key: str, default: float) -> float:
    raw = params.get(key, [None])[0]
    if raw is None or raw == "":
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _parse_str(params: dict[str, list[str]], key: str, default: str) -> str:
    raw = params.get(key, [None])[0]
    return raw.strip() if raw else default


def _parse_bool(params: dict[str, list[str]], key: str, default: bool) -> bool:
    raw = params.get(key, [None])[0]
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


class ApiHandler(BaseHTTPRequestHandler):
    server_port = 8080

    def log_message(self, fmt: str, *args: Any) -> None:
        print(f"[LuminaStudio] {self.address_string()} - {fmt % args}", flush=True)

    def _set_cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, X-VIP-Token, X-Edge-Tunnel-Secret, X-Signature, Stripe-Signature, webhook-signature, Range",
        )
        self.send_header(
            "Access-Control-Expose-Headers",
            "X-Output-Resolution, X-Output-Megapixels, X-Audio-Format, Content-Disposition, Accept-Ranges, Content-Range",
        )

    def _send_bytes(
        self,
        status: int,
        data: bytes,
        content_type: str,
        extra_headers: dict[str, str] | None = None,
    ) -> None:
        self.send_response(status)
        self._set_cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"})

    def _read_body(self, max_bytes: int = MAX_UPLOAD_BYTES) -> bytes:
        length_raw = self.headers.get("Content-Length", "0")
        try:
            length = int(length_raw)
        except ValueError as exc:
            raise ValueError("Invalid Content-Length header") from exc
        if length < 0:
            raise ValueError("Negative Content-Length")
        if length > max_bytes:
            raise OverflowError(f"Payload exceeds {max_bytes // (1024 * 1024)} MB limit")
        return self.rfile.read(length) if length > 0 else b""

    def _authorize_vip(self, params: dict[str, list[str]]) -> tuple[bool, bool, str]:
        """Returns (authorized, edge_trusted, token)."""
        token = self.headers.get("X-VIP-Token", "").strip() or _parse_str(params, "token", "")
        edge_secret = os.environ.get("EDGE_TUNNEL_SECRET", "").strip()
        req_edge = self.headers.get("X-Edge-Tunnel-Secret", "").strip()
        if edge_secret and req_edge and hmac.compare_digest(req_edge, edge_secret):
            return True, True, token
        status = billing_db.verify_pass(token)
        return bool(status.get("valid")), False, token

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._set_cors()
        self.end_headers()

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        qs = parse_qs(parsed.query)

        # Clean trailing-slash redirects so relative ./ assets resolve cleanly
        if route in ("/photo", "/vocal", "/video", "/ai-video", "/deconstruct"):
            target = route + "/" + (f"?{parsed.query}" if parsed.query else "")
            self.send_response(301)
            self._set_cors()
            self.send_header("Location", target)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        if route == "/api/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "app": "Lumina Studio",
                    "studio_version": "3.0-suite",
                    "modules": ["photo", "vocal", "video", "ai-video", "deconstruct"],
                    "port": self.server_port,
                    "vip_plan": "lifetime",
                    "vip_price_usd": 1.99,
                    "ffmpeg_available": video_exporter.ffmpeg_available(),
                    "ai_providers": ai_adapters.get_ai_provider_status(),
                    "video_gen_providers": video_gen_adapters.get_video_gen_providers(),
                    "deconstruct_providers": deconstruct_engine.get_deconstruct_providers(),
                    "live_payments": bool(os.environ.get("CHECKOUT_URL_1USD", "").strip()),
                },
            )
            return

        if route == "/api/app-config":
            apk_url = (
                os.environ.get("VITE_APK_DOWNLOAD_URL", "").strip()
                or os.environ.get("APK_DOWNLOAD_URL", "").strip()
            )
            self._send_json(
                200,
                {
                    "ok": True,
                    "app_name": "Lumina3D Studio",
                    "apk_download_url": apk_url,
                    "apk_version": os.environ.get("APK_VERSION", "3.2.0").strip() or "3.2.0",
                    "apk_size_mb": os.environ.get("APK_SIZE_MB", "8.4").strip() or "8.4",
                    "env_var_name": "VITE_APK_DOWNLOAD_URL",
                },
            )
            return

        if route == "/api/assets":
            kind = _parse_str(qs, "kind", "")
            self._send_json(200, {"ok": True, "assets": asset_store.list_assets(kind=kind or None)})
            return

        if route.startswith("/api/assets/"):
            rest = unquote(route[len("/api/assets/") :]).strip("/")
            parts = rest.split("/")
            aid = parts[0]
            if len(parts) == 2 and parts[1] == "file":
                fp = asset_store.get_asset_file_path(aid)
                if fp is None:
                    self._send_json(404, {"error": "asset_not_found"})
                    return
                self._serve_file_with_range(fp, cache_ctrl="public, max-age=3600")
                return
            if len(parts) == 2 and parts[1] == "thumb":
                tp = asset_store.get_asset_thumb_path(aid)
                if tp is None:
                    self._send_json(404, {"error": "thumb_not_found"})
                    return
                self._serve_file_with_range(tp, cache_ctrl="public, max-age=3600")
                return
            item = asset_store.get_asset(aid)
            if item is None:
                self._send_json(404, {"error": "asset_not_found"})
                return
            self._send_json(200, {"ok": True, "asset": item})
            return

        if route == "/api/jobs":
            self._send_json(200, {"ok": True, "jobs": job_manager.list_jobs()})
            return

        if route == "/api/demo/showcase":
            try:
                data = demo_showcase.ensure_demo_showcase(force=False)
                self._send_json(200, data)
            except Exception as exc:
                self.log_message("Demo showcase error: %s", exc)
                self._send_json(500, {"ok": False, "error": "demo_seed_failed", "message": str(exc)})
            return

        if route == "/api/deconstruct/sample":
            try:
                data = deconstruct_engine.ensure_sample_breakdown(force=False)
                self._send_json(200, data)
            except Exception as exc:
                self.log_message("Deconstruct sample error: %s", exc)
                self._send_json(500, {"ok": False, "error": "sample_failed", "message": str(exc)})
            return

        if route == "/api/vault":
            cat = _parse_str(qs, "category", "")
            self._send_json(200, {"ok": True, "items": vault_db.list_items(category=cat or None)})
            return

        if route.startswith("/api/deconstruct/remix-handoff/"):
            hid = unquote(route[len("/api/deconstruct/remix-handoff/") :]).strip("/")
            item = vault_db.get_remix_handoff(hid)
            if not item:
                self._send_json(404, {"error": "handoff_not_found"})
                return
            self._send_json(200, {"ok": True, **item})
            return

        if route.startswith("/api/jobs/assets/"):
            filename = unquote(route[len("/api/jobs/assets/") :]).strip()
            asset_path = job_manager.resolve_asset(filename)
            if asset_path is None:
                self._send_json(404, {"error": "asset_not_found", "message": f"Job asset not found: {filename}"})
                return
            self._serve_file_with_range(asset_path, cache_ctrl="public, max-age=3600")
            return

        if route.startswith("/api/jobs/"):
            job_id = route[len("/api/jobs/") :].strip().strip("/")
            job = job_manager.get_job(job_id)
            if job is None:
                self._send_json(404, {"error": "job_not_found", "message": f"Unknown job: {job_id}"})
                return
            self._send_json(200, {"ok": True, **job})
            return

        if route in ("/api/photo/samples", "/api/samples"):
            samples = photo_samples.generate_samples(force=False)
            self._send_json(200, {"samples": samples})
            return

        if route == "/api/vocal/samples":
            samples = vocal_samples.ensure_samples(force=False)
            self._send_json(200, {"samples": samples})
            return

        if route == "/api/video/samples":
            samples = video_samples.ensure_samples(force=False)
            self._send_json(200, {"samples": samples})
            return

        if route == "/api/verify-pass":
            token = _parse_str(qs, "token", "") or self.headers.get("X-VIP-Token", "").strip()
            self._send_json(200, billing_db.verify_pass(token))
            return

        if route == "/api/claim-pass":
            email = _parse_str(qs, "email", "")
            if not email:
                self._send_json(400, {"ok": False, "error": "missing_email"})
                return
            claimed = billing_db.claim_recent_paid_pass(email)
            if not claimed:
                self._send_json(404, {"ok": False, "error": "no_recent_paid_pass"})
                return
            self._send_json(200, claimed)
            return

        if route == "/api/stats":
            self._send_json(200, billing_db.get_stats())
            return

        if route.startswith("/api/"):
            self._send_json(404, {"error": "not_found", "message": f"Unknown API route: {route}"})
            return

        self._serve_static(route)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        if route.startswith("/api/assets/"):
            aid = unquote(route[len("/api/assets/") :]).strip("/")
            ok = asset_store.delete_asset(aid)
            self._send_json(200 if ok else 404, {"ok": ok, "id": aid})
            return
        if route.startswith("/api/vault/"):
            vid = unquote(route[len("/api/vault/") :]).strip("/")
            ok = vault_db.delete_item(vid)
            self._send_json(200 if ok else 404, {"ok": ok, "id": vid})
            return
        self._send_json(404, {"error": "not_found"})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        qs = parse_qs(parsed.query)

        try:
            # --- Photo 3D Darkroom (OpenCV) ---
            if route == "/api/analyze-depth":
                raw = self._read_body()
                if not raw:
                    self._send_json(400, {"error": "empty_image", "message": "Image body is required."})
                    return
                self._send_json(200, vision_engine.analyze_depth_and_normals(raw))
                return

            if route == "/api/ocr-scan":
                raw = self._read_body()
                if not raw:
                    self._send_json(400, {"error": "empty_image", "message": "Image body is required."})
                    return
                self._send_json(200, vision_engine.scan_ocr_zones(raw))
                return

            if route == "/api/face-restore":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                ai_bytes = self._decode_b64(payload.get("ai_image"))
                ref_bytes = self._decode_b64(payload.get("ref_face_image"))
                if not ai_bytes or not ref_bytes:
                    self._send_json(400, {"error": "missing_images", "message": "Both ai_image and ref_face_image are required."})
                    return
                res = vision_engine.restore_face_identity(
                    ai_bytes,
                    ref_bytes,
                    blend_strength=float(payload.get("blend_strength", 0.92)),
                    color_match=float(payload.get("color_match", 0.85)),
                    feather=float(payload.get("feather", 0.35)),
                    scale=float(payload.get("scale", 1.0)),
                    offset_x=float(payload.get("offset_x", 0.0)),
                    offset_y=float(payload.get("offset_y", 0.0)),
                )
                self._send_json(200, res)
                return

            if route == "/api/beauty-retouch":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                img_bytes = self._decode_b64(payload.get("image"))
                if not img_bytes:
                    self._send_json(400, {"error": "missing_image", "message": "image field required."})
                    return
                res = vision_engine.apply_beauty_retouch(
                    img_bytes,
                    blush=float(payload.get("blush", 0.55)),
                    blush_shade=str(payload.get("blush_shade", "rose")),
                    lip_tint=float(payload.get("lip_tint", 0.40)),
                    skin_smooth=float(payload.get("skin_smooth", 0.50)),
                    brighten=float(payload.get("brighten", 0.25)),
                    sharpen=float(payload.get("sharpen", 0.35)),
                )
                self._send_json(200, res)
                return

            if route == "/api/magic-erase":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                img_bytes = self._decode_b64(payload.get("image"))
                mask_bytes = self._decode_b64(payload.get("mask"))
                if not img_bytes or not mask_bytes:
                    self._send_json(400, {"error": "missing_payload", "message": "Both image and mask are required."})
                    return
                res = vision_engine.apply_magic_erase(img_bytes, mask_bytes, radius=int(payload.get("radius", 8)))
                self._send_json(200, res)
                return

            if route == "/api/outfit-change":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                img_bytes = self._decode_b64(payload.get("image"))
                mask_bytes = self._decode_b64(payload.get("mask")) or None
                if not img_bytes:
                    self._send_json(400, {"error": "missing_image", "message": "image field required."})
                    return
                res = vision_engine.apply_outfit_change(
                    img_bytes,
                    mask_bytes=mask_bytes,
                    outfit_style=str(payload.get("outfit_style", "black_suit")),
                    custom_hex=str(payload.get("custom_hex", "#18191e")),
                    fabric_finish=str(payload.get("fabric_finish", "matte")),
                    strength=float(payload.get("strength", 0.88)),
                )
                self._send_json(200, res)
                return

            if route == "/api/free-enhance":
                raw = self._read_body()
                if not raw:
                    self._send_json(400, {"error": "empty_image", "message": "Image body is required."})
                    return
                out_bytes, w, h, ct, ext = vision_engine.process_free_enhance(
                    raw,
                    shadow_lift=_parse_float(qs, "shadow_lift", 0.65),
                    denoise=_parse_float(qs, "denoise", 0.50),
                    warmth=_parse_float(qs, "warmth", 0.0),
                    contrast=_parse_float(qs, "contrast", 0.15),
                    clarity=_parse_float(qs, "clarity", 0.25),
                    ocr_crisp=_parse_float(qs, "ocr_crisp", 0.0),
                    aspect=_parse_str(qs, "aspect", "original"),
                    target_mp=_parse_float(qs, "target_mp", 0.0),
                    custom_w=int(_parse_float(qs, "custom_w", 0)),
                    custom_h=int(_parse_float(qs, "custom_h", 0)),
                    out_format=_parse_str(qs, "format", "jpg"),
                    quality=int(_parse_float(qs, "quality", 95)),
                    frame_style=_parse_str(qs, "frame_style", "none"),
                )
                mp = round((w * h) / 1_000_000.0, 2)
                self._send_bytes(
                    200,
                    out_bytes,
                    ct,
                    {
                        "X-Output-Resolution": f"{w}x{h}",
                        "X-Output-Megapixels": f"{mp:.2f}",
                        "Content-Disposition": f'attachment; filename="lumina-studio-clean-hd.{ext}"',
                    },
                )
                return

            if route == "/api/vip-render-4k":
                authorized, edge_trusted, token = self._authorize_vip(qs)
                if not authorized:
                    try:
                        self._read_body()
                    except Exception:
                        pass
                    self._send_json(
                        402,
                        {
                            "error": "vip_required",
                            "message": "Unlock Lumina Studio Lifetime VIP ($1.99) for 4K Photos + 24-Bit Vocals + 4K Cinema Video",
                        },
                    )
                    return
                raw = self._read_body()
                params = {
                    "shadow_lift": _parse_float(qs, "shadow_lift", 0.65),
                    "denoise": _parse_float(qs, "denoise", 0.50),
                    "warmth": _parse_float(qs, "warmth", 0.0),
                    "contrast": _parse_float(qs, "contrast", 0.15),
                    "clarity": _parse_float(qs, "clarity", 0.25),
                    "ocr_crisp": _parse_float(qs, "ocr_crisp", 0.0),
                    "light_x": _parse_float(qs, "light_x", 0.35),
                    "light_y": _parse_float(qs, "light_y", 0.30),
                    "light_z": _parse_float(qs, "light_z", 0.55),
                    "light_intensity": _parse_float(qs, "light_intensity", 0.85),
                    "light_color": _parse_str(qs, "light_color", "golden_hour"),
                    "ambient_dim": _parse_float(qs, "ambient_dim", 0.25),
                    "bokeh_blur": _parse_float(qs, "bokeh_blur", 0.35),
                    "focal_depth": _parse_float(qs, "focal_depth", 0.78),
                    "film_lut": _parse_str(qs, "film_lut", "none"),
                    "aspect": _parse_str(qs, "aspect", "original"),
                    "target_mp": _parse_float(qs, "target_mp", 0.0),
                    "custom_w": int(_parse_float(qs, "custom_w", 0)),
                    "custom_h": int(_parse_float(qs, "custom_h", 0)),
                    "out_format": _parse_str(qs, "format", "jpg"),
                    "quality": int(_parse_float(qs, "quality", 95)),
                    "frame_style": _parse_str(qs, "frame_style", "none"),
                }
                out_bytes, w, h, ct, ext = vision_engine.process_vip_4k(raw, params)
                if not edge_trusted:
                    billing_db.increment_export(token)
                mp = round((w * h) / 1_000_000.0, 2)
                self._send_bytes(
                    200,
                    out_bytes,
                    ct,
                    {
                        "X-Output-Resolution": f"{w}x{h}",
                        "X-Output-Megapixels": f"{mp:.2f}",
                        "Content-Disposition": f'attachment; filename="lumina-studio-vip-master.{ext}"',
                    },
                )
                return

            # --- Vocal Studio (NumPy DSP) ---
            if route == "/api/denoise":
                raw = self._read_body()
                if not raw:
                    self._send_json(400, {"error": "empty_audio", "message": "WAV audio body is required."})
                    return
                out_wav = dsp_engine.process_free_clean(
                    raw,
                    noise_clean=_parse_float(qs, "noise_clean", 0.8),
                    warmth=_parse_float(qs, "warmth", 0.5),
                    clarity=_parse_float(qs, "clarity", 0.5),
                )
                self._send_bytes(
                    200,
                    out_wav,
                    "audio/wav",
                    {
                        "X-Audio-Format": "16bit-mono",
                        "Content-Disposition": 'attachment; filename="lumina-studio-clean.wav"',
                    },
                )
                return

            if route == "/api/vip-master":
                authorized, edge_trusted, token = self._authorize_vip(qs)
                if not authorized:
                    try:
                        self._read_body()
                    except Exception:
                        pass
                    self._send_json(
                        402,
                        {
                            "error": "vip_required",
                            "message": "Unlock Lumina Studio Lifetime VIP ($1.99) for 4K Photos + 24-Bit Vocals + 4K Cinema Video",
                        },
                    )
                    return
                raw = self._read_body()
                if not raw:
                    self._send_json(400, {"error": "empty_audio", "message": "WAV audio body is required."})
                    return
                out_wav = dsp_engine.process_vip_master(
                    raw,
                    noise_clean=_parse_float(qs, "noise_clean", 0.85),
                    warmth=_parse_float(qs, "warmth", 0.75),
                    clarity=_parse_float(qs, "clarity", 0.70),
                    room=_parse_float(qs, "room", 0.45),
                    pitch_polish=_parse_float(qs, "pitch_polish", 0.70),
                    preset=_parse_str(qs, "preset", "studio_u87"),
                    tube_enabled=_parse_bool(qs, "tube", True),
                    doubler_enabled=_parse_bool(qs, "doubler", True),
                )
                if not edge_trusted:
                    billing_db.increment_export(token)
                self._send_bytes(
                    200,
                    out_wav,
                    "audio/wav",
                    {
                        "X-Audio-Format": "24bit-stereo",
                        "Content-Disposition": 'attachment; filename="lumina-studio-vip-24bit.wav"',
                    },
                )
                return

            # --- YouTube & Video Layer Deconstructor + Remix Vault ---
            if route == "/api/deconstruct/youtube":
                raw = self._read_body(max_bytes=64 * 1024)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                yt_url = str(payload.get("url") or "").strip()
                mode = str(payload.get("mode") or "deep").strip().lower()
                info = deconstruct_engine.inspect_youtube_url(yt_url, mode=mode)
                if info.get("can_download_direct") and deconstruct_engine.get_deconstruct_providers().get("ytdlp_local"):
                    vid = info["video_id"]
                    title = info["metadata"].get("title", f"YouTube {vid}")

                    def _run_yt(progress_cb, out_path: Path) -> dict[str, Any]:
                        progress_cb(4, f"Downloading YouTube ({vid}) via yt-dlp…")
                        tf = Path(tempfile.gettempdir()) / f"lumina_yt_{vid}.mp4"
                        if not deconstruct_engine.download_youtube_via_ytdlp(vid, tf):
                            raise RuntimeError("YouTube blocked/failed download. Upload an MP4 directly instead.")
                        try:
                            return deconstruct_engine.deconstruct_video_file(tf, title=title, mode=mode, progress_cb=progress_cb)
                        finally:
                            tf.unlink(missing_ok=True)

                    job = job_manager.submit_job("deconstruct", _run_yt, output_ext="mp4", meta={"youtube_id": vid, "title": title})
                    self._send_json(202, {"ok": True, "status": "queued", **info, **job})
                    return
                self._send_json(200, {**info, "status": "adapter_ready"})
                return

            if route == "/api/deconstruct/analyze":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                mode = str(payload.get("mode") or "deep").strip().lower()
                title = str(payload.get("title") or "Uploaded Video").strip()[:80]
                vpath = None
                is_temp = False
                if payload.get("asset_id"):
                    vpath = asset_store.get_asset_file_path(str(payload["asset_id"]))
                if vpath is None:
                    vpath, is_temp = self._resolve_video_input(payload)

                def _run_decon(progress_cb, out_path: Path) -> dict[str, Any]:
                    try:
                        return deconstruct_engine.deconstruct_video_file(vpath, title=title, mode=mode, progress_cb=progress_cb)
                    finally:
                        if is_temp:
                            try:
                                vpath.unlink(missing_ok=True)
                            except OSError:
                                pass

                job = job_manager.submit_job("deconstruct", _run_decon, output_ext="mp4", meta={"title": title, "mode": mode})
                self._send_json(202, {"ok": True, **job})
                return

            if route == "/api/deconstruct/visual-layers":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                img_b = self._decode_b64(payload.get("image"))
                if not img_b and payload.get("asset_id"):
                    fp = asset_store.get_asset_file_path(str(payload["asset_id"]))
                    img_b = fp.read_bytes() if fp else b""
                if not img_b:
                    self._send_json(400, {"error": "missing_image"})
                    return
                self._send_json(200, deconstruct_engine.extract_visual_layers(img_b))
                return

            if route == "/api/vault":
                raw = self._read_body(max_bytes=4 * 1024 * 1024)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                item = vault_db.save_item(
                    category=str(payload.get("category") or "motion_clips"),
                    name=str(payload.get("name") or "Saved Layer"),
                    payload=payload.get("payload") if isinstance(payload.get("payload"), dict) else {},
                    tags=payload.get("tags") if isinstance(payload.get("tags"), list) else [],
                    asset_id=payload.get("asset_id"),
                    thumb_url=payload.get("thumb_url"),
                    item_id=payload.get("id"),
                )
                self._send_json(201, {"ok": True, "item": item})
                return

            if route.startswith("/api/vault/") and route.endswith("/delete"):
                vid = unquote(route[len("/api/vault/") : -len("/delete")]).strip("/")
                ok = vault_db.delete_item(vid)
                self._send_json(200 if ok else 404, {"ok": ok, "id": vid})
                return

            if route == "/api/deconstruct/remix-handoff":
                raw = self._read_body(max_bytes=4 * 1024 * 1024)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                rec = vault_db.save_remix_handoff(payload)
                self._send_json(201, {"ok": True, **rec})
                return

            # --- Shared Media Asset Store ---
            if route == "/api/demo/seed-showcase":
                raw = self._read_body(max_bytes=16 * 1024)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                force = bool(payload.get("force", False))
                self._send_json(200, demo_showcase.ensure_demo_showcase(force=force))
                return

            if route == "/api/assets":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload"})
                    return
                payload = json.loads(raw.decode("utf-8"))
                data_bytes = self._decode_b64(payload.get("data_b64"))
                if not data_bytes:
                    self._send_json(400, {"error": "missing_data_b64"})
                    return
                saved = asset_store.save_asset(
                    data_bytes=data_bytes,
                    name=str(payload.get("name") or "asset"),
                    kind=str(payload.get("kind") or "image"),
                    mime_type=str(payload.get("mime_type") or "application/octet-stream"),
                    source_module=str(payload.get("source_module") or "upload"),
                    metadata=payload.get("metadata") if isinstance(payload.get("metadata"), dict) else None,
                )
                self._send_json(201, {"ok": True, "asset": saved})
                return

            if route.startswith("/api/assets/") and route.endswith("/delete"):
                aid = unquote(route[len("/api/assets/") : -len("/delete")]).strip("/")
                ok = asset_store.delete_asset(aid)
                self._send_json(200 if ok else 404, {"ok": ok, "id": aid})
                return

            # --- Photo Studio Pro AI Endpoints ---
            if route == "/api/photo/remove-bg":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                img_b = self._decode_b64(payload.get("image"))
                bg_b = self._decode_b64(payload.get("bg_image")) or None
                if not img_b:
                    self._send_json(400, {"error": "missing_image"})
                    return
                res = photo_ai_ops.remove_or_replace_bg(
                    img_b,
                    bg_mode=str(payload.get("bg_mode", "transparent")),
                    bg_color=str(payload.get("bg_color", "#0e0b16")),
                    bg_image_bytes=bg_b,
                )
                self._send_json(200, res)
                return

            if route == "/api/photo/upscale":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                img_b = self._decode_b64(payload.get("image"))
                if not img_b:
                    self._send_json(400, {"error": "missing_image"})
                    return
                res = photo_ai_ops.upscale_image(img_b, scale=int(payload.get("scale", 2)))
                self._send_json(200, res)
                return

            if route == "/api/photo/outpaint":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                img_b = self._decode_b64(payload.get("image"))
                if not img_b:
                    self._send_json(400, {"error": "missing_image"})
                    return
                res = photo_ai_ops.outpaint_image(img_b, target_aspect=str(payload.get("target_aspect", "9:16")))
                self._send_json(200, res)
                return

            # --- Audio & Voice Studio Pro Endpoints ---
            if route == "/api/audio/silence-detect":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                ctype = (self.headers.get("Content-Type") or "").lower()
                if "application/json" in ctype:
                    payload = json.loads(raw.decode("utf-8"))
                    aud_b = self._decode_b64(payload.get("audio_b64"))
                    thr = float(payload.get("threshold_db", -35.0))
                    min_ms = int(payload.get("min_silence_ms", 450))
                else:
                    aud_b = raw
                    thr = _parse_float(qs, "threshold_db", -35.0)
                    min_ms = int(_parse_float(qs, "min_silence_ms", 450))
                if not aud_b:
                    self._send_json(400, {"error": "empty_audio"})
                    return
                self._send_json(200, audio_pro_engine.detect_silences(aud_b, threshold_db=thr, min_silence_ms=min_ms))
                return

            if route == "/api/audio/process":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                aud_b = self._decode_b64(payload.get("audio_b64"))
                bgm_b = self._decode_b64(payload.get("bgm_b64")) or None
                if not aud_b and payload.get("asset_id"):
                    fp = asset_store.get_asset_file_path(str(payload["asset_id"]))
                    aud_b = fp.read_bytes() if fp else b""
                if not bgm_b and payload.get("bgm_asset_id"):
                    bp = asset_store.get_asset_file_path(str(payload["bgm_asset_id"]))
                    bgm_b = bp.read_bytes() if bp else None
                if not aud_b:
                    self._send_json(400, {"error": "empty_audio"})
                    return
                out_bytes, mime, ext, meta = audio_pro_engine.process_audio_pro(aud_b, payload, bgm_bytes=bgm_b)
                self._send_bytes(
                    200,
                    out_bytes,
                    mime,
                    {
                        "X-Audio-Format": ext,
                        "X-Audio-Duration": str(meta["duration_sec"]),
                        "Content-Disposition": f'attachment; filename="lumina-voice-pro.{ext}"',
                    },
                )
                return

            if route == "/api/audio/tts":
                raw = self._read_body(max_bytes=128 * 1024)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                audio_bytes, mime, ext, engine = audio_pro_engine.generate_tts(
                    text=str(payload.get("text", "")),
                    voice=str(payload.get("voice", "vi-VN-HoaiMyNeural")),
                    rate=str(payload.get("rate", "+0%")),
                )
                if payload.get("save_to_store"):
                    saved = asset_store.save_asset(
                        audio_bytes,
                        name=f"TTS Voice ({payload.get('voice', 'AI')}).{ext}",
                        kind="audio",
                        mime_type=mime,
                        source_module="vocal",
                        metadata={"provider": engine, "script": str(payload.get("text", ""))[:300]},
                    )
                    self._send_json(201, {"ok": True, "asset": saved, "provider": engine})
                    return
                self._send_bytes(200, audio_bytes, mime, {"X-Audio-Format": engine, "Content-Disposition": f'attachment; filename="tts-voice.{ext}"'})
                return

            if route == "/api/audio/analyze":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                aud_b = self._decode_b64(payload.get("audio_b64"))
                if not aud_b and payload.get("asset_id"):
                    fp = asset_store.get_asset_file_path(str(payload["asset_id"]))
                    aud_b = fp.read_bytes() if fp else b""
                if not aud_b:
                    self._send_json(400, {"error": "empty_audio"})
                    return
                res = audio_pro_engine.analyze_audio(aud_b, script_text=str(payload.get("script_text", "")))
                self._send_json(200, res)
                return

            # --- AI Video Generator Jobs (Talking Photo, I2V + Audio Sync, Auto Story) ---
            if route == "/api/jobs/ai-video/talking-photo":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                img_id = str(payload.get("image_asset_id") or "")
                aud_id = str(payload.get("audio_asset_id") or "")
                img_p = asset_store.get_asset_file_path(img_id)
                aud_p = asset_store.get_asset_file_path(aud_id)
                if not img_p or not aud_p:
                    self._send_json(400, {"error": "missing_assets", "message": "Valid image_asset_id and audio_asset_id required."})
                    return

                def _run_talking(progress_cb, out_path: Path) -> dict[str, Any]:
                    info = video_gen_adapters.generate_talking_photo(img_p, aud_p, payload, out_path, progress_cb=progress_cb)
                    saved = asset_store.save_asset(
                        out_path.read_bytes(),
                        name=f"AI Talking Photo ({payload.get('aspect', '9:16')}).mp4",
                        kind="video",
                        mime_type="video/mp4",
                        source_module="ai_video",
                        metadata={**info, "mode": "talking_photo"},
                    )
                    return {
                        **info,
                        "result_asset_id": saved["id"],
                        "result_asset": saved,
                        "timeline_handoff": {"video_asset_id": saved["id"], "audio_asset_id": aud_id, "captions": []},
                    }

                job = job_manager.submit_job("talking", _run_talking, output_ext="mp4", meta={"mode": "talking_photo"})
                self._send_json(202, {"ok": True, **job})
                return

            if route == "/api/jobs/ai-video/image-to-video":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                s_id = str(payload.get("start_image_asset_id") or "")
                e_id = str(payload.get("end_image_asset_id") or "")
                a_id = str(payload.get("audio_asset_id") or "")
                s_p = asset_store.get_asset_file_path(s_id)
                e_p = asset_store.get_asset_file_path(e_id) if e_id else None
                a_p = asset_store.get_asset_file_path(a_id) if a_id else None
                if not s_p:
                    self._send_json(400, {"error": "missing_start_image"})
                    return

                def _run_i2v(progress_cb, out_path: Path) -> dict[str, Any]:
                    info = video_gen_adapters.generate_image_to_video(s_p, e_p, a_p, payload, out_path, progress_cb=progress_cb)
                    saved = asset_store.save_asset(
                        out_path.read_bytes(),
                        name=f"AI I2V {payload.get('camera_motion', 'zoom_in')}.mp4",
                        kind="video",
                        mime_type="video/mp4",
                        source_module="ai_video",
                        metadata={**info, "mode": "image_to_video"},
                    )
                    return {
                        **info,
                        "result_asset_id": saved["id"],
                        "result_asset": saved,
                        "timeline_handoff": {"video_asset_id": saved["id"], "audio_asset_id": a_id or None, "captions": []},
                    }

                job = job_manager.submit_job("i2v", _run_i2v, output_ext="mp4", meta={"mode": "image_to_video"})
                self._send_json(202, {"ok": True, **job})
                return

            if route == "/api/jobs/ai-video/auto-story":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                ids = payload.get("image_asset_ids") or []
                img_paths = [p for p in (asset_store.get_asset_file_path(str(i)) for i in ids) if p is not None]
                a_id = str(payload.get("audio_asset_id") or "")
                a_p = asset_store.get_asset_file_path(a_id)
                if not img_paths or not a_p:
                    self._send_json(400, {"error": "missing_assets", "message": "At least 1 image and 1 audio asset required."})
                    return

                def _run_story(progress_cb, out_path: Path) -> dict[str, Any]:
                    info = video_gen_adapters.generate_auto_story(img_paths, a_p, payload, out_path, progress_cb=progress_cb)
                    saved = asset_store.save_asset(
                        out_path.read_bytes(),
                        name=f"AI Story ({len(img_paths)} scenes).mp4",
                        kind="video",
                        mime_type="video/mp4",
                        source_module="ai_video",
                        metadata={**info, "mode": "auto_story"},
                    )
                    return {
                        **info,
                        "result_asset_id": saved["id"],
                        "result_asset": saved,
                        "timeline_handoff": {
                            "video_asset_id": saved["id"],
                            "audio_asset_id": a_id,
                            "captions": info.get("captions") or [],
                        },
                    }

                job = job_manager.submit_job("story", _run_story, output_ext="mp4", meta={"mode": "auto_story"})
                self._send_json(202, {"ok": True, **job})
                return

            # --- AI Video/Image Object Selection, Tracking Inpainting, Cutout & FFmpeg Export ---
            if route == "/api/ai/segment-point":
                raw = self._read_body(max_bytes=MAX_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                img_bytes = self._decode_b64(payload.get("image"))
                if not img_bytes:
                    self._send_json(400, {"error": "missing_image", "message": "image field required."})
                    return
                res = ai_adapters.segment_point(
                    img_bytes,
                    norm_x=float(payload.get("x", 0.5)),
                    norm_y=float(payload.get("y", 0.5)),
                    radius=float(payload.get("radius", 0.14)),
                )
                self._send_json(200, res)
                return

            if route == "/api/jobs/video-inpaint":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                mask_bytes = self._decode_b64(payload.get("mask_b64") or payload.get("mask"))
                if not mask_bytes:
                    self._send_json(400, {"error": "missing_mask", "message": "mask_b64 field required."})
                    return
                video_path, is_temp = self._resolve_video_input(payload)
                start_sec = float(payload.get("start_sec", 0.0))
                end_sec = float(payload.get("end_sec", 4.0))
                mask_time_sec = float(payload.get("mask_time_sec", start_sec))
                radius = int(payload.get("radius", 9))

                def _run_inpaint(progress_cb, out_path: Path) -> dict[str, Any]:
                    try:
                        return ai_adapters.inpaint_video_segment(
                            video_path=video_path,
                            mask_bytes=mask_bytes,
                            start_sec=start_sec,
                            end_sec=end_sec,
                            mask_time_sec=mask_time_sec,
                            output_path=out_path,
                            radius=radius,
                            progress_cb=progress_cb,
                        )
                    finally:
                        if is_temp:
                            try:
                                video_path.unlink()
                            except OSError:
                                pass

                job = job_manager.submit_job("inpaint", _run_inpaint, output_ext="mp4", meta={"start_sec": start_sec, "end_sec": end_sec})
                self._send_json(202, {"ok": True, **job})
                return

            if route == "/api/jobs/video-cutout":
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "JSON payload required."})
                    return
                payload = json.loads(raw.decode("utf-8"))
                video_path, is_temp = self._resolve_video_input(payload)
                start_sec = float(payload.get("start_sec", 0.0))
                end_sec = float(payload.get("end_sec", 4.0))
                bg_mode = str(payload.get("bg_mode", "blur")).strip().lower()
                bg_color = str(payload.get("bg_color", "#0b0d14")).strip()

                def _run_cutout(progress_cb, out_path: Path) -> dict[str, Any]:
                    try:
                        return ai_adapters.cutout_video_segment(
                            video_path=video_path,
                            start_sec=start_sec,
                            end_sec=end_sec,
                            bg_mode=bg_mode,
                            bg_color_hex=bg_color,
                            output_path=out_path,
                            progress_cb=progress_cb,
                        )
                    finally:
                        if is_temp:
                            try:
                                video_path.unlink()
                            except OSError:
                                pass

                job = job_manager.submit_job("cutout", _run_cutout, output_ext="mp4", meta={"bg_mode": bg_mode, "start_sec": start_sec, "end_sec": end_sec})
                self._send_json(202, {"ok": True, **job})
                return

            if route == "/api/video/extract-audio":
                ctype = (self.headers.get("Content-Type") or "").lower()
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_payload", "message": "Video or JSON payload required."})
                    return
                if "application/json" in ctype:
                    payload = json.loads(raw.decode("utf-8"))
                    vpath, is_temp = self._resolve_video_input(payload)
                else:
                    tf = tempfile.NamedTemporaryFile(delete=False, suffix=".mp4")
                    tf.write(raw)
                    tf.close()
                    vpath, is_temp = Path(tf.name), True
                try:
                    has_aud, wav_bytes = video_exporter.extract_audio_wav(vpath)
                finally:
                    if is_temp:
                        try:
                            vpath.unlink()
                        except OSError:
                            pass
                if not has_aud or not wav_bytes:
                    self._send_json(200, {"ok": True, "has_audio": False, "message": "No audio track detected in clip."})
                    return
                self._send_bytes(
                    200,
                    wav_bytes,
                    "audio/wav",
                    {
                        "X-Audio-Format": "16bit-stereo-extracted",
                        "Content-Disposition": 'attachment; filename="extracted-audio.wav"',
                    },
                )
                return

            if route == "/api/export/video":
                out_w = int(_parse_float(qs, "width", 0))
                out_h = int(_parse_float(qs, "height", 0))
                out_fps = int(_parse_float(qs, "fps", 30))
                bitrate = _parse_float(qs, "bitrate", 8.0)
                needs_vip = out_w > 1920 or out_h > 1920 or out_fps > 30
                authorized, edge_trusted, token = (True, False, "")
                if needs_vip:
                    authorized, edge_trusted, token = self._authorize_vip(qs)
                    if not authorized:
                        try:
                            self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                        except Exception:
                            pass
                        self._send_json(
                            402,
                            {
                                "error": "vip_required",
                                "message": "Unlock Lumina Studio Lifetime VIP ($1.99) for 4K / 60fps MP4 Studio Export.",
                            },
                        )
                        return
                raw = self._read_body(max_bytes=MAX_VIDEO_UPLOAD_BYTES)
                if not raw:
                    self._send_json(400, {"error": "empty_video", "message": "Video body is required."})
                    return
                mp4_bytes = video_exporter.transcode_to_mp4(raw, width=out_w, height=out_h, fps=out_fps, bitrate_mbps=bitrate)
                if needs_vip and not edge_trusted:
                    billing_db.increment_export(token)
                res_hdr = f"{out_w}x{out_h}" if (out_w >= 64 and out_h >= 64) else "source"
                self._send_bytes(
                    200,
                    mp4_bytes,
                    "video/mp4",
                    {
                        "X-Output-Resolution": res_hdr,
                        "Content-Disposition": f'attachment; filename="lumina-studio-master-{res_hdr}.mp4"',
                    },
                )
                return

            # --- Video Cinema Studio (Client WebGL2/MediaRecorder, server VIP-gated) ---
            if route == "/api/video/authorize-export":
                authorized, edge_trusted, token = self._authorize_vip(qs)
                try:
                    self._read_body(max_bytes=64 * 1024)
                except Exception:
                    pass
                if not authorized:
                    self._send_json(
                        402,
                        {
                            "error": "vip_required",
                            "message": "Unlock Lumina Studio Lifetime VIP ($1.99) for 4K Photos + 24-Bit Vocals + 4K Cinema Video",
                        },
                    )
                    return
                if not edge_trusted:
                    billing_db.increment_export(token)
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "authorized": True,
                        "max_resolution": "4K-60fps",
                    },
                )
                return

            # --- Unified Checkout & Webhook ---
            if route == "/api/checkout":
                raw = self._read_body(max_bytes=128 * 1024)
                data = json.loads(raw.decode("utf-8")) if raw else {}
                email = str(data.get("email") or "guest@luminastudio.app").strip()
                mode = str(data.get("mode") or "auto").strip().lower()
                checkout_url = os.environ.get("CHECKOUT_URL_1USD", "").strip()
                if checkout_url and mode != "sandbox":
                    sep = "&" if "?" in checkout_url else "?"
                    target = f"{checkout_url}{sep}email={email}&checkout[email]={email}"
                    self._send_json(200, {"ok": True, "mode": "live", "checkout_url": target})
                    return
                info = billing_db.create_pass(
                    email=email,
                    amount_cents=199,
                    mode="sandbox" if mode == "auto" else mode,
                    duration_seconds=billing_db.LIFETIME_SECONDS,
                )
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "pass_token": info["pass_token"],
                        "expires_at": info["expires_at"],
                        "remaining_seconds": info["remaining_seconds"],
                        "plan": info["plan"],
                        "mode": info["mode"],
                    },
                )
                return

            if route == "/api/webhooks/payment":
                raw = self._read_body(max_bytes=512 * 1024)
                secret = os.environ.get("WEBHOOK_SECRET", "").strip()
                sig = self.headers.get("X-Signature") or self.headers.get("Stripe-Signature") or ""
                if secret and not billing_db.verify_webhook_signature(raw, sig, secret):
                    self._send_json(401, {"error": "invalid_signature"})
                    return
                payload = json.loads(raw.decode("utf-8")) if raw else {}
                data_obj = payload.get("data", {}) if isinstance(payload, dict) else {}
                email = (
                    data_obj.get("customer", {}).get("email")
                    or data_obj.get("attributes", {}).get("user_email")
                    or payload.get("email")
                    or "vip@luminastudio.app"
                )
                info = billing_db.create_pass(
                    email=str(email),
                    amount_cents=199,
                    mode="live_paid",
                    duration_seconds=billing_db.LIFETIME_SECONDS,
                )
                self._send_json(200, {"ok": True, "pass_token": info["pass_token"], "expires_at": info["expires_at"]})
                return

            self._send_json(404, {"error": "not_found", "message": f"Unknown API route: {route}"})
        except OverflowError as exc:
            self._send_json(413, {"error": "payload_too_large", "message": str(exc)})
        except (ValueError, TypeError) as exc:
            self._send_json(400, {"error": "bad_request", "message": str(exc)})
        except json.JSONDecodeError:
            self._send_json(400, {"error": "invalid_json", "message": "Malformed JSON body."})
        except Exception as exc:
            self.log_message("Server error: %s", exc)
            self._send_json(500, {"error": "server_error", "message": str(exc)})

    @staticmethod
    def _decode_b64(val: Any) -> bytes:
        s = str(val or "").strip()
        if not s:
            return b""
        if "," in s and s.startswith("data:"):
            s = s.split(",", 1)[1]
        try:
            return base64.b64decode(s, validate=True)
        except Exception as exc:
            raise ValueError("Invalid base64 payload.") from exc

    def _resolve_video_input(self, payload: dict[str, Any]) -> tuple[Path, bool]:
        """Resolve either a local sample_url inside frontend/video/samples or base64 video_b64."""
        sample_url = str(payload.get("sample_url") or "").strip()
        if sample_url:
            clean = unquote(sample_url.split("?", 1)[0])
            clean = clean.replace("./samples/", "").lstrip("/")
            if clean.startswith("video/samples/"):
                clean = clean[len("video/samples/") :]
            elif clean.startswith("samples/"):
                clean = clean[len("samples/") :]
            samples_root = (FRONTEND_DIR / "video" / "samples").resolve()
            candidate = (samples_root / Path(clean).name).resolve()
            try:
                candidate.relative_to(samples_root)
            except ValueError as exc:
                raise ValueError("Invalid sample_url path") from exc
            if candidate.is_file():
                return candidate, False
            raise ValueError(f"Sample clip not found: {clean}")

        video_b64 = payload.get("video_b64") or payload.get("video")
        video_bytes = self._decode_b64(video_b64)
        if not video_bytes:
            raise ValueError("Provide either video_b64 or sample_url.")
        tf = tempfile.NamedTemporaryFile(delete=False, suffix=".mp4")
        tf.write(video_bytes)
        tf.close()
        return Path(tf.name), True

    def _serve_file_with_range(self, target: Path, cache_ctrl: str = "no-cache") -> None:
        ext = target.suffix.lower()
        ct = MIME_TYPES.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()

        range_hdr = self.headers.get("Range")
        if range_hdr and ext in {".wav", ".mp3", ".ogg", ".webm", ".mp4", ".mov"}:
            m = re.match(r"bytes=(\d*)-(\d*)", range_hdr.strip())
            if m:
                total = len(data)
                start = int(m.group(1)) if m.group(1) else 0
                end = int(m.group(2)) if m.group(2) else total - 1
                end = min(end, total - 1)
                if 0 <= start <= end < total:
                    chunk = data[start : end + 1]
                    self._send_bytes(
                        206,
                        chunk,
                        ct,
                        {
                            "Accept-Ranges": "bytes",
                            "Content-Range": f"bytes {start}-{end}/{total}",
                            "Cache-Control": cache_ctrl,
                        },
                    )
                    return

        headers = {"Cache-Control": cache_ctrl}
        if ext in {".wav", ".mp3", ".ogg", ".webm", ".mp4", ".mov"}:
            headers["Accept-Ranges"] = "bytes"
        self._send_bytes(200, data, ct, headers)

    def _serve_static(self, route: str) -> None:
        rel = unquote(route).lstrip("/")
        if not rel or rel.endswith("/"):
            rel = rel + "index.html"

        target = (FRONTEND_DIR / rel).resolve()
        try:
            target.relative_to(FRONTEND_DIR)
        except ValueError:
            self._send_json(403, {"error": "forbidden", "message": "Access denied"})
            return

        if target.is_dir():
            target = (target / "index.html").resolve()

        if not target.exists() or not target.is_file():
            self._send_json(404, {"error": "not_found", "message": f"File not found: /{rel}"})
            return

        ext = target.suffix.lower()
        cache_ctrl = "no-cache" if ext in {".html", ".js", ".css", ".webmanifest"} else "public, max-age=3600"
        self._serve_file_with_range(target, cache_ctrl=cache_ctrl)
