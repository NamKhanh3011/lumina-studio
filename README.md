# Lumina Studio — Unified 3D Photo Relighting & Vocal AI Suite

**One app. One backend. One `$1.99` Lifetime All-Access VIP Pass.**

Combines:
- **Photo 3D Darkroom (`/photo/`)** — Real-time WebGL2 3D normal-map relighting, draggable 3D light orb, optical `f/1.4` DSLR bokeh, cinema film LUTs, free Clean HD (`1920p`), and `3840px` 4K UHD VIP export.
- **Vocal Studio (`/vocal/`)** — Real-time Web Audio A/B/C console, STFT Wiener denoise, pitch polish, tube saturation, 5 studio convolution reverb presets, live mic recording, video remux, free 16-bit Clean WAV, and 24-bit Stereo VIP export.

## Structure
```
lumina-studio/
├── server.py               # Single server (default port 8080)
├── run.bat                 # 1-click local launch
├── share_online.bat        # 1-click Cloudflare Named VPC tunnel
├── test_local.py           # Full 0-token local test suite
├── Dockerfile / render.yaml / requirements.txt
├── backend/
│   ├── api_handler.py      # Unified REST + static + /photo & /vocal routing
│   ├── billing_db.py       # Single SQLite Lifetime VIP table
│   ├── vision_engine.py    # OpenCV depth/normals, shadow rescue, 4K bokeh
│   ├── dsp_engine.py       # NumPy STFT denoise, pitch polish, 24-bit stereo IR
│   ├── photo_samples.py
│   └── vocal_samples.py
└── frontend/
    ├── index.html          # Unified Studio Hub
    ├── hub.css / hub.js
    ├── manifest.webmanifest / sw.js / icons/
    ├── photo/              # Photo 3D Darkroom UI + samples
    └── vocal/              # Vocal Studio UI + samples
```

## Live Production URLs
- **Official 24/7 Edge + PC VPC Tunnel:** https://studio.namkhanh3011.workers.dev
- **Photo 3D Darkroom:** https://studio.namkhanh3011.workers.dev/photo/
- **Vocal Studio:** https://studio.namkhanh3011.workers.dev/vocal/
- **GitHub Pages Fallback:** https://namkhanh3011.github.io/lumina-studio/

## Polar.sh / Lemon Squeezy Setup ($1.99 Lifetime One-Time)
- **Redirect URL:** `https://studio.namkhanh3011.workers.dev/?payment=success`
- **Webhook URL:** `https://studio.namkhanh3011.workers.dev/api/webhooks/payment` (`order.paid`)
- Set `CHECKOUT_URL_1USD` and `WEBHOOK_SECRET` in Cloudflare Worker **Variables & Secrets** (or `.env` locally).
