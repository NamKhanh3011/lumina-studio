"""Unified HTTP API & static file handler for Lumina Studio (Photo 3D + Vocal AI)."""

from __future__ import annotations

import base64
import hmac
import json
import mimetypes
import os
import re
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from . import billing_db, dsp_engine, photo_samples, video_samples, vision_engine, vocal_samples

PROJECT_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIR = (PROJECT_ROOT / "frontend").resolve()
MAX_UPLOAD_BYTES = 50 * 1024 * 1024  # 50 MB safety cap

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
        if route in ("/photo", "/vocal", "/video"):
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
                    "modules": ["photo", "vocal", "video"],
                    "port": self.server_port,
                    "vip_plan": "lifetime",
                    "vip_price_usd": 1.99,
                    "live_payments": bool(os.environ.get("CHECKOUT_URL_1USD", "").strip()),
                },
            )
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
                def _b64_to_bytes(val: Any) -> bytes:
                    s = str(val or "").strip()
                    if "," in s and s.startswith("data:"):
                        s = s.split(",", 1)[1]
                    return base64.b64decode(s) if s else b""
                ai_bytes = _b64_to_bytes(payload.get("ai_image"))
                ref_bytes = _b64_to_bytes(payload.get("ref_face_image"))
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
                s = str(payload.get("image") or "").strip()
                if "," in s and s.startswith("data:"):
                    s = s.split(",", 1)[1]
                img_bytes = base64.b64decode(s) if s else b""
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
                def _dec_b64(val: Any) -> bytes:
                    t = str(val or "").strip()
                    if "," in t and t.startswith("data:"):
                        t = t.split(",", 1)[1]
                    return base64.b64decode(t) if t else b""
                img_bytes = _dec_b64(payload.get("image"))
                mask_bytes = _dec_b64(payload.get("mask"))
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
                def _dec_b64_o(val: Any) -> bytes:
                    t = str(val or "").strip()
                    if "," in t and t.startswith("data:"):
                        t = t.split(",", 1)[1]
                    return base64.b64decode(t) if t else b""
                img_bytes = _dec_b64_o(payload.get("image"))
                mask_bytes = _dec_b64_o(payload.get("mask")) or None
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
        except ValueError as exc:
            self._send_json(400, {"error": "bad_request", "message": str(exc)})
        except json.JSONDecodeError:
            self._send_json(400, {"error": "invalid_json", "message": "Malformed JSON body."})
        except Exception as exc:
            self.log_message("Server error: %s", exc)
            self._send_json(500, {"error": "server_error", "message": str(exc)})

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
        ct = MIME_TYPES.get(ext) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        data = target.read_bytes()
        cache_ctrl = "no-cache" if ext in {".html", ".js", ".css", ".webmanifest"} else "public, max-age=3600"

        # Support Range requests for smooth WAV audio & WebM/MP4 video scrubbing
        range_hdr = self.headers.get("Range")
        if range_hdr and ext in {".wav", ".mp3", ".ogg", ".webm", ".mp4"}:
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
        if ext in {".wav", ".mp3", ".ogg", ".webm", ".mp4"}:
            headers["Accept-Ranges"] = "bytes"
        self._send_bytes(200, data, ct, headers)
