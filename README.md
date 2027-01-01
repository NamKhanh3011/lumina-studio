# Lumina Studio — Unified 3-in-1 Photo 3D, Vocal AI & Video Cinema Suite

**One app. One backend. One `$1.99` Lifetime All-Access VIP Pass.**

Combines:
- **Photo 3D Darkroom (`/photo/`)** — Real-time WebGL2 3D normal-map relighting, draggable 3D light orb, optical `f/1.4` DSLR bokeh, cinema film LUTs, free Clean HD (`1920p`), and `3840px` 4K UHD VIP export.
- **Vocal Studio (`/vocal/`)** — Real-time Web Audio A/B/C console, STFT Wiener denoise, pitch polish, tube saturation, 5 studio convolution reverb presets, live mic recording, video remux, free 16-bit Clean WAV, and 24-bit Stereo VIP export.
- **Video Cinema Studio (`/video/`)** — Real-time 60fps WebGL2 video color grading, draggable Before/After split curtain, 6 Cinema LUTs, 35mm halation glow, draggable spotlight orb, Web Audio voice cleanup, timeline trimming, speed (`0.5×–2.0×`), `9:16`/`16:9`/`2.39:1` framing, free Clean HD export, and 4K/60fps VIP master export.

## Structure
```
lumina-studio/
├── server.py               # Single server (default port 8080)
├── run.bat                 # 1-click local launch
├── share_online.bat        # 1-click Cloudflare Named VPC tunnel
├── test_local.py           # Full 0-token local test suite
├── Dockerfile / render.yaml / requirements.txt
├── backend/
│   ├── api_handler.py      # Unified REST + static + /photo, /vocal & /video routing
│   ├── billing_db.py       # Single SQLite Lifetime VIP table
│   ├── vision_engine.py    # OpenCV depth/normals, shadow rescue, 4K bokeh
│   ├── dsp_engine.py       # NumPy STFT denoise, pitch polish, 24-bit stereo IR
│   ├── photo_samples.py
│   ├── vocal_samples.py
│   └── video_samples.py    # OpenCV VP80 WebM demo clips generator
└── frontend/
    ├── index.html          # Unified 3-in-1 Studio Hub
    ├── hub.css / hub.js
    ├── manifest.webmanifest / sw.js / icons/
    ├── photo/              # Photo 3D Darkroom UI + samples
    ├── vocal/              # Vocal Studio UI + samples
    └── video/              # Video Cinema Studio UI + WebM samples
```

## Live Production URLs
- **Official 24/7 Edge + PC VPC Tunnel:** https://studio.namkhanh3011.workers.dev
- **Photo 3D Darkroom:** https://studio.namkhanh3011.workers.dev/photo/
- **Vocal Studio:** https://studio.namkhanh3011.workers.dev/vocal/
- **Video Cinema Studio:** https://studio.namkhanh3011.workers.dev/video/
- **GitHub Pages Fallback:** https://namkhanh3011.github.io/lumina-studio/

## Polar.sh / Lemon Squeezy Setup ($1.99 Lifetime One-Time)
- **Redirect URL:** `https://studio.namkhanh3011.workers.dev/?payment=success`
- **Webhook URL:** `https://studio.namkhanh3011.workers.dev/api/webhooks/payment` (`order.paid`)
- Set `CHECKOUT_URL_1USD` and `WEBHOOK_SECRET` in Cloudflare Worker **Variables & Secrets** (or `.env` locally).
