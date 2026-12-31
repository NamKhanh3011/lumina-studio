@echo off
title Lumina Studio — 3D Photo & Vocal AI (Port 8080)
cd /d %~dp0
start http://127.0.0.1:8080
python server.py --port 8080
