@echo off
title Lumina Studio — Live Permanent Cloudflare VPC Tunnel (Port 8080)
echo ========================================================================
echo   Permanent Live URL : https://studio.namkhanh3011.workers.dev
echo   Local Server       : http://127.0.0.1:8080
echo ========================================================================
start "Lumina Studio Backend (8080)" cmd /k "cd /d %~dp0 && python server.py --port 8080"
timeout /t 2 /nobreak >nul
"C:\Users\namkh\.gemini\antigravity\scratch\bin\cloudflared.exe" tunnel --no-autoupdate run --protocol quic --token-file "C:\Users\namkh\.gemini\antigravity\scratch\bin\.cf_tunnel_token"
