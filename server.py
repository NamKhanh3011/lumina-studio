"""Lumina Studio — Unified 3D Photo & Vocal AI Server (Port 8080)."""

from __future__ import annotations

import argparse
import os
from http.server import ThreadingHTTPServer
from pathlib import Path

from backend import asset_store, billing_db, photo_samples, video_samples, vocal_samples
from backend.api_handler import ApiHandler

PROJECT_ROOT = Path(__file__).resolve().parent


def _load_dotenv(env_path: Path) -> None:
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def main() -> None:
    _load_dotenv(PROJECT_ROOT / ".env")
    parser = argparse.ArgumentParser(description="Lumina Studio — Merged 3D Photo, Vocal AI & Video Cinema SaaS")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"), help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")), help="Bind port (default: 8080)")
    args = parser.parse_args()

    billing_db.init_db()
    asset_store.init_db()
    p_samples = photo_samples.generate_samples(force=False)
    v_samples = vocal_samples.ensure_samples(force=False)
    vid_samples = video_samples.ensure_samples(force=False)
    ApiHandler.server_port = args.port

    server = ThreadingHTTPServer((args.host, args.port), ApiHandler)
    display_host = "127.0.0.1" if args.host == "0.0.0.0" else args.host
    url = f"http://{display_host}:{args.port}"
    print("=" * 66)
    print("  Lumina Studio — Unified 3-in-1 Photo, Vocal & Video AI Suite")
    print(f"  Hub UI       : {url}/")
    print(f"  Photo 3D     : {url}/photo/  ({len(p_samples)} samples)")
    print(f"  Vocal Studio : {url}/vocal/  ({len(v_samples)} samples)")
    print(f"  Video Cinema : {url}/video/  ({len(vid_samples)} samples)")
    print(f"  AI Video Gen : {url}/ai-video/  (Talking Photo • I2V • Auto Story)")
    print("  VIP Plan     : $1.99 Lifetime All-Access (Photo 4K + Vocal 24-Bit + Video 4K)")
    print("=" * 66, flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Lumina Studio server...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
