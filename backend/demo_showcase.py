"""Flagship Demo Showcase Seeder for Lumina Studio 3.0.

Idempotently generates & registers real showcase media in the Shared Media Asset Store:
  - Demo portrait & 3 story scene photos (from frontend/photo/samples)
  - Demo voiceover WAV with deliberate silent pauses (for 1-click Auto Silence Removal & Auto-Ducking)
  - Demo backing lo-fi beat WAV (for Overdubbing & Auto-Ducking)
  - 1 pre-rendered real H.264/AAC Flagship AI Story MP4 registered as completed job 'demo-flagship-story'
"""

from __future__ import annotations

import json
import threading
import wave
from pathlib import Path
from typing import Any

import numpy as np

from . import asset_store, job_manager, photo_samples, video_gen_adapters, vocal_samples

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = (PROJECT_ROOT / "data").resolve()
SHOWCASE_META_PATH = (DATA_DIR / "demo_showcase.json").resolve()
PHOTO_SAMPLES_DIR = (PROJECT_ROOT / "frontend" / "photo" / "samples").resolve()
VOCAL_SAMPLES_DIR = (PROJECT_ROOT / "frontend" / "vocal" / "samples").resolve()
DEMO_JOB_ID = "demo-flagship-story"
DEMO_VIDEO_FILENAME = "demo_showcase_story.mp4"

_LOCK = threading.Lock()


def _write_wav_mono_16bit(path: Path, samples: np.ndarray, sr: int = 24000) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(samples, -0.98, 0.98)
    pcm = (clipped * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def ensure_demo_audio_files() -> tuple[Path, Path]:
    """Generate deterministic real WAV demo files: voice take with clear silent pauses + lo-fi beat."""
    VOCAL_SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    voice_path = VOCAL_SAMPLES_DIR / "demo_voice_with_pauses.wav"
    beat_path = VOCAL_SAMPLES_DIR / "demo_lofi_beat.wav"
    sr = 24000

    if not voice_path.is_file() or voice_path.stat().st_size < 1024:
        # 3 expressive formant-like speech phrases separated by 0.85s deliberate pauses (total ~7.6s)
        total_sec = 7.6
        t = np.linspace(0, total_sec, int(sr * total_sec), endpoint=False, dtype=np.float32)
        sig = np.zeros_like(t)

        phrases = [
            (0.15, 2.05, 165.0, 210.0),   # Phrase 1
            (2.90, 4.75, 182.0, 155.0),   # Pause 0.85s before this
            (5.60, 7.35, 174.0, 228.0),   # Pause 0.85s before this
        ]
        rng = np.random.default_rng(42)
        for s0, s1, f0_start, f0_end in phrases:
            idx = (t >= s0) & (t <= s1)
            lt = t[idx] - s0
            dur = s1 - s0
            f0 = np.linspace(f0_start, f0_end, lt.size, dtype=np.float32)
            # Subtle syllable vibrato & amplitude envelope
            syl = np.maximum(0.0, np.sin(2.0 * np.pi * 3.8 * lt) * 0.55 + 0.55)
            win = np.minimum(1.0, lt / 0.06) * np.minimum(1.0, (dur - lt) / 0.08)
            phase = 2.0 * np.pi * np.cumsum(f0 + 4.5 * np.sin(2.0 * np.pi * 5.2 * lt)) / sr
            voiced = (
                0.55 * np.sin(phase)
                + 0.30 * np.sin(2.0 * phase)
                + 0.14 * np.sin(3.0 * phase)
                + 0.06 * np.sin(4.0 * phase)
            )
            breath = rng.normal(0, 0.015, lt.size).astype(np.float32)
            sig[idx] = (voiced * syl + breath) * win * 0.68

        # Tiny realistic room floor during silences (-52 dBFS) so silence detector still cuts them cleanly
        sig += rng.normal(0, 0.0022, t.size).astype(np.float32)
        _write_wav_mono_16bit(voice_path, sig, sr)

    if not beat_path.is_file() or beat_path.stat().st_size < 1024:
        # 8.0s warm lo-fi chill beat (85 BPM kick + soft Rhodes chord pad + crisp hi-hat)
        total_sec = 8.0
        t = np.linspace(0, total_sec, int(sr * total_sec), endpoint=False, dtype=np.float32)
        beat_dur = 60.0 / 85.0
        chords = [
            (220.0, 261.63, 329.63, 392.00),  # Am7
            (174.61, 220.00, 261.63, 329.63), # Fmaj7
            (196.00, 246.94, 293.66, 392.00), # G6
            (164.81, 196.00, 246.94, 329.63), # Em7
        ]
        sig = np.zeros_like(t)
        bar_len = total_sec / len(chords)
        for i, freqs in enumerate(chords):
            b0 = i * bar_len
            b1 = (i + 1) * bar_len
            mask = (t >= b0) & (t < b1)
            lt = t[mask] - b0
            env = np.minimum(1.0, lt / 0.14) * np.exp(-lt * 0.35)
            pad = sum(np.sin(2.0 * np.pi * f * lt) for f in freqs) / len(freqs)
            sig[mask] += pad * env * 0.32

        # Soft kick every beat + off-beat hat
        rng = np.random.default_rng(7)
        for k in range(int(total_sec / beat_dur) + 1):
            kt0 = k * beat_dur
            k_mask = (t >= kt0) & (t < kt0 + 0.22)
            if np.any(k_mask):
                lt = t[k_mask] - kt0
                kick_f = 54.0 + 95.0 * np.exp(-lt * 24.0)
                kick = np.sin(2.0 * np.pi * np.cumsum(kick_f) / sr) * np.exp(-lt * 13.0)
                sig[k_mask] += kick * 0.48
            ht0 = kt0 + beat_dur * 0.5
            h_mask = (t >= ht0) & (t < ht0 + 0.045)
            if np.any(h_mask):
                lt = t[h_mask] - ht0
                hat = rng.normal(0, 1.0, lt.size).astype(np.float32) * np.exp(-lt * 85.0)
                sig[h_mask] += hat * 0.09

        _write_wav_mono_16bit(beat_path, sig, sr)

    return voice_path, beat_path


def _asset_exists(asset_id: str | None) -> bool:
    if not asset_id:
        return False
    return asset_store.get_asset_file_path(asset_id) is not None


def _build_default_captions(total_dur: float) -> list[dict[str, Any]]:
    dur = max(3.0, float(total_dur))
    q = dur / 3.0
    return [
        {"start": 0.0, "end": round(q, 2), "text": "Lumina Studio Pro 3.0"},
        {"start": round(q, 2), "end": round(q * 2.0, 2), "text": "3D Photo • Voice • AI Video"},
        {"start": round(q * 2.0, 2), "end": round(dur, 2), "text": "Edit Full Timeline in 1 Click"},
    ]


def ensure_demo_showcase(force: bool = False) -> dict[str, Any]:
    """Idempotently seed Shared Media Asset Store + Demo Job Showcase and return full payload."""
    with _LOCK:
        photo_samples.generate_samples(force=False)
        vocal_samples.ensure_samples(force=False)
        voice_path, beat_path = ensure_demo_audio_files()

        DATA_DIR.mkdir(parents=True, exist_ok=True)
        saved_meta: dict[str, Any] = {}
        if SHOWCASE_META_PATH.is_file() and not force:
            try:
                saved_meta = json.loads(SHOWCASE_META_PATH.read_text(encoding="utf-8"))
            except Exception:
                saved_meta = {}

        # Photo assets
        photo_files = sorted(
            [p for p in PHOTO_SAMPLES_DIR.glob("*.jpg") if p.is_file()],
            key=lambda p: p.name,
        )
        story_ids: list[str] = [aid for aid in (saved_meta.get("story_image_ids") or []) if _asset_exists(aid)]
        if force or len(story_ids) < min(3, len(photo_files)):
            story_ids = []
            label_map = {
                "backlit_portrait.jpg": "Demo Portrait — Golden Sunset",
                "night_cafe.jpg": "Demo Scene — Twilight Cafe",
                "indoor_desk.jpg": "Demo Scene — Studio Perfume",
            }
            for pf in photo_files[:3]:
                ast = asset_store.save_asset(
                    pf.read_bytes(),
                    name=label_map.get(pf.name, pf.stem.replace("_", " ").title()),
                    kind="image",
                    mime_type="image/jpeg",
                    source_module="photo",
                    metadata={"demo": True, "sample_file": pf.name},
                )
                story_ids.append(ast["id"])

        portrait_id = saved_meta.get("portrait_id")
        if force or not _asset_exists(portrait_id):
            portrait_id = story_ids[0] if story_ids else None

        # Audio assets (voice with pauses + lo-fi backing beat)
        voice_id = saved_meta.get("voice_id")
        if force or not _asset_exists(voice_id):
            v_ast = asset_store.save_asset(
                voice_path.read_bytes(),
                name="Demo Voiceover (With Pauses)",
                kind="audio",
                mime_type="audio/wav",
                source_module="vocal",
                metadata={"demo": True, "has_pauses": True},
            )
            voice_id = v_ast["id"]

        bgm_id = saved_meta.get("bgm_id")
        if force or not _asset_exists(bgm_id):
            b_ast = asset_store.save_asset(
                beat_path.read_bytes(),
                name="Demo Lo-Fi Velvet Beat (85 BPM)",
                kind="audio",
                mime_type="audio/wav",
                source_module="vocal",
                metadata={"demo": True, "bpm": 85},
            )
            bgm_id = b_ast["id"]

        # Pre-rendered Flagship AI Story MP4
        video_out_path = (job_manager.JOBS_DIR / DEMO_VIDEO_FILENAME).resolve()
        video_id = saved_meta.get("video_id")
        captions = saved_meta.get("captions") or []
        story_info = saved_meta.get("story_info") or {}

        need_video = force or not video_out_path.is_file() or video_out_path.stat().st_size < 10_000 or not _asset_exists(video_id)
        if need_video and story_ids and _asset_exists(voice_id):
            img_paths = [p for p in (asset_store.get_asset_file_path(i) for i in story_ids) if p is not None]
            aud_path = asset_store.get_asset_file_path(bgm_id or voice_id) or voice_path
            story_info = video_gen_adapters.generate_auto_story(
                image_paths=img_paths,
                audio_path=aud_path,
                opts={
                    "aspect": "9:16",
                    "mode": "beat",
                    "transition": "crossfade",
                    "script_text": "Lumina Studio Pro 3.0. 3D Photo Voice AI Video. Edit Full Timeline in 1 Click.",
                    "caption_style": "capcut_ruby",
                    "burn_captions": True,
                },
                output_path=video_out_path,
            )
            captions = story_info.get("captions") or _build_default_captions(float(story_info.get("duration_sec") or 8.0))
            vid_ast = asset_store.save_asset(
                video_out_path.read_bytes(),
                name="Flagship AI Story Reel (9:16)",
                kind="video",
                mime_type="video/mp4",
                source_module="ai_video",
                metadata={**story_info, "demo": True, "mode": "auto_story"},
            )
            video_id = vid_ast["id"]

        if not captions:
            captions = _build_default_captions(float(story_info.get("duration_sec") or 8.0))

        # Always ensure job_manager holds the completed demo job record in memory
        handoff = {
            "video_asset_id": video_id,
            "audio_asset_id": bgm_id or voice_id,
            "voice_asset_id": voice_id,
            "captions": captions,
            "aspect": "9:16",
        }
        vid_asset = asset_store.get_asset(video_id) if video_id else None
        job_result = {
            **story_info,
            "provider": story_info.get("provider") or "local_beat_story_ffmpeg",
            "duration_sec": story_info.get("duration_sec") or (vid_asset or {}).get("metadata", {}).get("duration_sec", 8.0),
            "result_asset_id": video_id,
            "result_asset": vid_asset,
            "captions": captions,
            "timeline_handoff": handoff,
            "is_demo": True,
        }
        demo_job = job_manager.register_prebuilt_job(
            job_id=DEMO_JOB_ID,
            kind="story",
            output_filename=DEMO_VIDEO_FILENAME,
            result=job_result,
            meta={"mode": "auto_story", "is_demo": True, "title": "Flagship AI Story Reel (Demo)"},
            message="Ready — 3-scene Beat-Sync + Burned Captions (Demo)",
        )

        meta_out = {
            "portrait_id": portrait_id,
            "story_image_ids": story_ids,
            "voice_id": voice_id,
            "bgm_id": bgm_id,
            "video_id": video_id,
            "demo_job_id": DEMO_JOB_ID,
            "demo_video_filename": DEMO_VIDEO_FILENAME,
            "captions": captions,
            "story_info": story_info,
        }
        SHOWCASE_META_PATH.write_text(json.dumps(meta_out, indent=2), encoding="utf-8")

        return {
            "ok": True,
            "demo": meta_out,
            "job": demo_job,
            "assets": asset_store.list_assets(),
        }
