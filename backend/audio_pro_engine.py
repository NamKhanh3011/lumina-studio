"""Audio & Voice Studio Pro Engine: Silence Detection, DSP/Pitch/EQ/Auto-Ducking, Beat/STT Analysis & TTS."""

from __future__ import annotations

import asyncio
import json
import math
import os
import re
import subprocess
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
from scipy import signal as sp_signal

from .video_exporter import get_ffmpeg_exe


def _decode_to_mono_f32(raw_bytes: bytes, sr: int = 44100) -> tuple[np.ndarray, int]:
    """Decode any audio/video bytes to mono float32 [-1, 1] via bundled FFmpeg."""
    ffmpeg = get_ffmpeg_exe()
    with tempfile.TemporaryDirectory() as td:
        inp = Path(td) / "input.bin"
        inp.write_bytes(raw_bytes)
        res = subprocess.run(
            [ffmpeg, "-y", "-i", str(inp), "-vn", "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", str(sr), "pipe:1"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=60,
            check=False,
        )
        if res.returncode != 0 or not res.stdout:
            raise ValueError("Unable to decode audio data via FFmpeg.")
        pcm = np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0
        return pcm, sr


def _encode_f32_to_bytes(audio: np.ndarray, sr: int, fmt: str = "wav") -> tuple[bytes, str, str]:
    """Encode mono or stereo float32 array to real WAV or MP3 bytes via FFmpeg."""
    clean = np.clip(audio, -0.99, 0.99)
    if clean.ndim == 1:
        channels = 1
        pcm = (clean * 32767.0).astype(np.int16)
    else:
        channels = clean.shape[1]
        pcm = (clean * 32767.0).astype(np.int16).reshape(-1)

    f = (fmt or "wav").strip().lower()
    ffmpeg = get_ffmpeg_exe()
    with tempfile.TemporaryDirectory() as td:
        ext = "mp3" if f == "mp3" else "wav"
        out_path = Path(td) / f"out.{ext}"
        cmd = [
            ffmpeg, "-y",
            "-f", "s16le",
            "-ar", str(sr),
            "-ac", str(channels),
            "-i", "pipe:0",
        ]
        if ext == "mp3":
            cmd.extend(["-c:a", "libmp3lame", "-b:a", "192k"])
            mime = "audio/mpeg"
        else:
            cmd.extend(["-c:a", "pcm_s16le"])
            mime = "audio/wav"
        cmd.append(str(out_path))
        res = subprocess.run(cmd, input=pcm.tobytes(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False)
        if res.returncode != 0 or not out_path.is_file():
            raise RuntimeError(f"Audio encode failed: {res.stderr.decode('utf-8', errors='ignore')[-300:]}")
        return out_path.read_bytes(), mime, ext


def detect_silences(raw_bytes: bytes, threshold_db: float = -35.0, min_silence_ms: int = 450) -> dict[str, Any]:
    """Detect silent pauses above min_silence_ms below threshold_db and return keep_segments."""
    audio, sr = _decode_to_mono_f32(raw_bytes, sr=16000)
    total_dur = len(audio) / float(sr)
    win = max(160, int(sr * 0.02))  # 20ms frame
    num_frames = len(audio) // win
    if num_frames == 0:
        return {"ok": True, "original_duration": round(total_dur, 3), "trimmed_duration": round(total_dur, 3), "silences": [], "keep_segments": [{"start": 0.0, "end": round(total_dur, 3)}]}

    frames = audio[: num_frames * win].reshape(num_frames, win)
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    db = 20.0 * np.log10(rms + 1e-12)
    is_silent = db < float(threshold_db)

    min_frames = max(2, int(round(min_silence_ms / 20.0)))
    silences: list[dict[str, float]] = []
    start_idx: int | None = None
    for i, sil in enumerate(is_silent):
        if sil and start_idx is None:
            start_idx = i
        elif not sil and start_idx is not None:
            if (i - start_idx) >= min_frames:
                silences.append({"start": round(start_idx * 0.02, 3), "end": round(i * 0.02, 3)})
            start_idx = None
    if start_idx is not None and (num_frames - start_idx) >= min_frames:
        silences.append({"start": round(start_idx * 0.02, 3), "end": round(total_dur, 3)})

    keep: list[dict[str, float]] = []
    cursor = 0.0
    pad = 0.06  # 60ms natural breath padding
    for s in silences:
        seg_end = max(cursor, min(total_dur, s["start"] + pad))
        if seg_end - cursor > 0.08:
            keep.append({"start": round(cursor, 3), "end": round(seg_end, 3)})
        cursor = max(seg_end, s["end"] - pad)
    if total_dur - cursor > 0.08:
        keep.append({"start": round(cursor, 3), "end": round(total_dur, 3)})
    if not keep:
        keep = [{"start": 0.0, "end": round(total_dur, 3)}]

    trimmed_dur = sum(k["end"] - k["start"] for k in keep)
    return {
        "ok": True,
        "original_duration": round(total_dur, 3),
        "trimmed_duration": round(trimmed_dur, 3),
        "removed_sec": round(max(0.0, total_dur - trimmed_dur), 3),
        "silences": silences,
        "keep_segments": keep,
    }


def _apply_biquad_eq(audio: np.ndarray, sr: int, bass_db: float, mid_db: float, treble_db: float) -> np.ndarray:
    out = audio.copy()
    # Butterworth low/band/high split for clean zero-artifact 3-band EQ
    if abs(bass_db) > 0.1 or abs(mid_db) > 0.1 or abs(treble_db) > 0.1:
        sos_low = sp_signal.butter(2, 220.0 / (sr * 0.5), btype="lowpass", output="sos")
        sos_high = sp_signal.butter(2, 3200.0 / (sr * 0.5), btype="highpass", output="sos")
        low = sp_signal.sosfilt(sos_low, out)
        high = sp_signal.sosfilt(sos_high, out)
        mid = out - low - high
        g_low = 10.0 ** (max(-12.0, min(12.0, bass_db)) / 20.0)
        g_mid = 10.0 ** (max(-12.0, min(12.0, mid_db)) / 20.0)
        g_high = 10.0 ** (max(-12.0, min(12.0, treble_db)) / 20.0)
        out = low * g_low + mid * g_mid + high * g_high
    return out


def _spectral_denoise(audio: np.ndarray, sr: int, strength: float) -> np.ndarray:
    if strength <= 0.01 or audio.size < 2048:
        return audio
    n_fft = 1024
    hop = 256
    f, t, z = sp_signal.stft(audio, fs=sr, nperseg=n_fft, noverlap=n_fft - hop)
    mag = np.abs(z)
    # Estimate noise floor from quietest 15% of frames
    frame_energy = np.mean(mag, axis=0)
    quiet_count = max(3, int(len(frame_energy) * 0.15))
    quiet_idx = np.argsort(frame_energy)[:quiet_count]
    noise_floor = np.median(mag[:, quiet_idx], axis=1, keepdims=True)
    # Soft Wiener-like spectral gate
    thresh = noise_floor * (1.0 + strength * 2.2)
    gain = np.clip((mag - thresh * 0.72) / (mag + 1e-9), 0.12, 1.0)
    z_clean = z * (1.0 - strength + strength * gain)
    _, out = sp_signal.istft(z_clean, fs=sr, nperseg=n_fft, noverlap=n_fft - hop)
    return out[: len(audio)].astype(np.float32)


def _pitch_and_speed_ffmpeg(audio: np.ndarray, sr: int, pitch_semitones: float, speed: float) -> np.ndarray:
    p = max(-12.0, min(12.0, float(pitch_semitones or 0.0)))
    spd = max(0.5, min(2.0, float(speed or 1.0)))
    if abs(p) < 0.05 and abs(spd - 1.0) < 0.01:
        return audio

    pitch_factor = 2.0 ** (p / 12.0)
    comp_tempo = spd / pitch_factor
    # Chain atempo filters to stay inside FFmpeg's [0.5, 2.0] range per stage
    atempo_parts: list[str] = []
    rem = comp_tempo
    while rem > 2.0:
        atempo_parts.append("atempo=2.0")
        rem /= 2.0
    while rem < 0.5:
        atempo_parts.append("atempo=0.5")
        rem /= 0.5
    atempo_parts.append(f"atempo={rem:.4f}")

    af = f"asetrate={int(round(sr * pitch_factor))},aresample={sr}," + ",".join(atempo_parts)
    pcm = (np.clip(audio, -0.99, 0.99) * 32767.0).astype(np.int16)
    ffmpeg = get_ffmpeg_exe()
    res = subprocess.run(
        [ffmpeg, "-y", "-f", "s16le", "-ar", str(sr), "-ac", "1", "-i", "pipe:0", "-af", af, "-f", "s16le", "-ar", str(sr), "-ac", "1", "pipe:1"],
        input=pcm.tobytes(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60,
        check=False,
    )
    if res.returncode != 0 or not res.stdout:
        return audio
    return np.frombuffer(res.stdout, dtype=np.int16).astype(np.float32) / 32768.0


def process_audio_pro(
    raw_bytes: bytes,
    opts: dict[str, Any],
    bgm_bytes: bytes | None = None,
) -> tuple[bytes, str, str, dict[str, Any]]:
    """Run full Audio Studio Pro DSP chain + optional Auto-Ducking BGM mixdown -> WAV or MP3."""
    sr = 44100
    voice, _ = _decode_to_mono_f32(raw_bytes, sr=sr)

    # 1) Optional silence removal / keep_segments splice
    keep_segments = opts.get("keep_segments")
    if isinstance(keep_segments, list) and keep_segments:
        chunks = []
        for seg in keep_segments:
            s_idx = max(0, int(round(float(seg.get("start", 0.0)) * sr)))
            e_idx = min(len(voice), int(round(float(seg.get("end", 0.0)) * sr)))
            if e_idx - s_idx > 256:
                c = voice[s_idx:e_idx].copy()
                # Micro-crossfade to avoid clicks
                f_n = min(180, len(c) // 4)
                if f_n > 1:
                    c[:f_n] *= np.linspace(0.0, 1.0, f_n, dtype=np.float32)
                    c[-f_n:] *= np.linspace(1.0, 0.0, f_n, dtype=np.float32)
                chunks.append(c)
        if chunks:
            voice = np.concatenate(chunks)

    # 2) HPF + Spectral Denoise
    denoise = float(opts.get("denoise", 0.0))
    if denoise > 0.02:
        sos_hp = sp_signal.butter(2, 75.0 / (sr * 0.5), btype="highpass", output="sos")
        voice = sp_signal.sosfilt(sos_hp, voice).astype(np.float32)
        voice = _spectral_denoise(voice, sr, min(1.0, denoise))

    # 3) Independent Pitch Shift & Speed
    pitch = float(opts.get("pitch_semitones", 0.0))
    speed = float(opts.get("speed", 1.0))
    voice = _pitch_and_speed_ffmpeg(voice, sr, pitch, speed)

    # 4) 3-Band EQ
    voice = _apply_biquad_eq(
        voice,
        sr,
        float(opts.get("bass_db", 0.0)),
        float(opts.get("mid_db", 0.0)),
        float(opts.get("treble_db", 0.0)),
    ).astype(np.float32)

    # 5) Subtle Reverb / Echo
    reverb = max(0.0, min(1.0, float(opts.get("reverb", 0.0))))
    if reverb > 0.02:
        delay_s = int(sr * 0.085)
        wet = np.zeros_like(voice)
        if len(voice) > delay_s:
            wet[delay_s:] = voice[:-delay_s] * 0.45
            d2 = int(sr * 0.19)
            if len(voice) > d2:
                wet[d2:] += voice[:-d2] * 0.25
        voice = voice * (1.0 - reverb * 0.25) + wet * (reverb * 0.65)

    # 6) Gain (0% - 300%) + Fade In / Fade Out
    gain = max(0.0, min(3.0, float(opts.get("gain", 1.0))))
    voice = voice * gain
    fade_in = max(0.0, float(opts.get("fade_in", 0.0)))
    fade_out = max(0.0, float(opts.get("fade_out", 0.0)))
    if fade_in > 0.01:
        n_fi = min(len(voice), int(round(fade_in * sr)))
        if n_fi > 1:
            voice[:n_fi] *= np.linspace(0.0, 1.0, n_fi, dtype=np.float32)
    if fade_out > 0.01:
        n_fo = min(len(voice), int(round(fade_out * sr)))
        if n_fo > 1:
            voice[-n_fo:] *= np.linspace(1.0, 0.0, n_fo, dtype=np.float32)

    # 7) Optional Auto-Ducking BGM Mixdown
    auto_duck = bool(opts.get("auto_duck", True))
    duck_depth = max(0.1, min(0.9, float(opts.get("duck_depth", 0.65))))
    bgm_vol = max(0.0, min(1.5, float(opts.get("bgm_volume", 0.35))))
    if bgm_bytes:
        bgm, _ = _decode_to_mono_f32(bgm_bytes, sr=sr)
        if bgm.size > 0:
            # Loop or trim BGM to match voice length
            if len(bgm) < len(voice):
                reps = int(math.ceil(len(voice) / float(len(bgm))))
                bgm = np.tile(bgm, reps)[: len(voice)]
            else:
                bgm = bgm[: len(voice)]
            bgm = bgm * bgm_vol
            if auto_duck:
                env_win = max(128, int(sr * 0.08))
                kernel = np.ones(env_win, dtype=np.float32) / env_win
                v_env = np.convolve(np.abs(voice), kernel, mode="same")
                speaking = np.clip((v_env - 0.025) / 0.06, 0.0, 1.0)
                duck_gain = 1.0 - speaking * duck_depth
                bgm = bgm * duck_gain
            voice = voice + bgm

    # Soft peak limiter
    peak = float(np.max(np.abs(voice)) + 1e-9)
    if peak > 0.96:
        voice = np.tanh(voice * (0.95 / peak) * 1.1) / np.tanh(1.1)

    stereo = np.stack([voice, voice], axis=1)
    out_fmt = str(opts.get("format", "wav")).strip().lower()
    out_bytes, mime, ext = _encode_f32_to_bytes(stereo, sr, fmt=out_fmt)
    return out_bytes, mime, ext, {
        "duration_sec": round(len(voice) / float(sr), 3),
        "sample_rate": sr,
        "format": ext,
        "channels": 2,
    }


def generate_tts(text: str, voice: str = "vi-VN-HoaiMyNeural", rate: str = "+0%") -> tuple[bytes, str, str, str]:
    """Generate real spoken voice audio via OpenAI TTS (if configured) or edge-tts."""
    clean_text = (text or "").strip()[:1800]
    if not clean_text:
        raise ValueError("TTS text cannot be empty.")

    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    mode = os.environ.get("AI_PROVIDER_MODE", "auto").strip().lower()
    if openai_key and mode != "local":
        req = urllib.request.Request(
            "https://api.openai.com/v1/audio/speech",
            data=json.dumps({"model": "tts-1", "voice": "alloy", "input": clean_text}).encode("utf-8"),
            headers={"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return resp.read(), "audio/mpeg", "mp3", "openai_tts"
        except Exception:
            pass

    # Free high-quality neural TTS via edge-tts
    try:
        import edge_tts  # type: ignore

        async def _synth() -> bytes:
            comm = edge_tts.Communicate(clean_text, voice=voice or "vi-VN-HoaiMyNeural", rate=rate or "+0%")
            chunks: list[bytes] = []
            async for ch in comm.stream():
                if ch.get("type") == "audio" and ch.get("data"):
                    chunks.append(ch["data"])
            return b"".join(chunks)

        mp3_bytes = asyncio.run(_synth())
        if mp3_bytes and len(mp3_bytes) > 256:
            return mp3_bytes, "audio/mpeg", "mp3", "edge_tts"
    except Exception as exc:
        raise RuntimeError(f"TTS unavailable (check internet or OPENAI_API_KEY): {exc}") from exc
    raise RuntimeError("TTS returned empty audio stream.")


def _try_openai_whisper(raw_bytes: bytes) -> list[dict[str, Any]] | None:
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key:
        return None
    boundary = "----LuminaWhisperBoundary9876"
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\nwhisper-1\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\nverbose_json\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n".encode() + raw_bytes + b"\r\n",
        f"--{boundary}--\r\n".encode(),
    ]
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/transcriptions",
        data=b"".join(parts),
        headers={"Authorization": f"Bearer {key}", "Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            segs = data.get("segments") or []
            return [
                {"start": round(float(s["start"]), 2), "end": round(float(s["end"]), 2), "text": str(s["text"]).strip()}
                for s in segs if str(s.get("text", "")).strip()
            ]
    except Exception:
        return None


def analyze_audio(raw_bytes: bytes, script_text: str = "") -> dict[str, Any]:
    """Detect musical beats (BPM + timestamps) and generate phrase-aligned Auto Captions."""
    sr = 16000
    audio, _ = _decode_to_mono_f32(raw_bytes, sr=sr)
    dur = len(audio) / float(sr)

    # 1) Spectral-flux onset/beat detection via STFT
    n_fft = 512
    hop = 256
    beats_sec: list[float] = []
    bpm = 110.0
    if len(audio) > 2048:
        _, t_arr, z = sp_signal.stft(audio, fs=sr, nperseg=n_fft, noverlap=n_fft - hop)
        mag = np.abs(z)
        diff = np.maximum(0.0, np.diff(mag, axis=1, prepend=mag[:, :1]))
        onset_env = np.sum(diff, axis=0)
        onset_env = onset_env / (np.max(onset_env) + 1e-9)
        min_dist = max(4, int(round(0.32 * sr / hop)))  # >=320ms apart (~max 187 BPM)
        peaks, _ = sp_signal.find_peaks(onset_env, height=0.28, distance=min_dist)
        beats_sec = [round(float(t_arr[p]), 3) for p in peaks if p < len(t_arr)]
        if len(beats_sec) >= 3:
            intervals = np.diff(beats_sec)
            med = float(np.median(intervals))
            if med > 0.2:
                bpm = round(max(55.0, min(195.0, 60.0 / med)), 1)

    if not beats_sec:
        step = 1.5
        cur = 0.0
        while cur < dur:
            beats_sec.append(round(cur, 3))
            cur += step

    # 2) Speech-to-Text captions (Whisper if configured, else phrase-synced script or speech segments)
    captions = _try_openai_whisper(raw_bytes)
    caption_engine = "openai_whisper"
    if not captions:
        caption_engine = "local_energy_phrases"
        sil_info = detect_silences(raw_bytes, threshold_db=-34.0, min_silence_ms=320)
        phrases = sil_info.get("keep_segments") or [{"start": 0.0, "end": round(dur, 3)}]
        words = [w for w in re.split(r"\s+", (script_text or "").strip()) if w]
        if words:
            # Split script proportionally across detected voice phrases (or uniform 2.2s chunks)
            if len(phrases) == 1 and dur > 3.2:
                n_chunks = max(2, min(len(words), int(math.ceil(dur / 2.4))))
                dt = dur / float(n_chunks)
                phrases = [{"start": round(i * dt, 2), "end": round(min(dur, (i + 1) * dt), 2)} for i in range(n_chunks)]
            total_p = len(phrases)
            w_per = max(1, int(math.ceil(len(words) / float(total_p))))
            captions = []
            for idx, ph in enumerate(phrases):
                chunk = " ".join(words[idx * w_per : (idx + 1) * w_per]).strip()
                if chunk:
                    captions.append({"start": round(ph["start"], 2), "end": round(ph["end"], 2), "text": chunk})
        else:
            captions = [
                {"start": round(ph["start"], 2), "end": round(ph["end"], 2), "text": f"Scene {idx + 1}"}
                for idx, ph in enumerate(phrases[:16])
            ]

    return {
        "ok": True,
        "duration_sec": round(dur, 3),
        "bpm": bpm,
        "beats_sec": beats_sec,
        "captions": captions,
        "caption_engine": caption_engine,
    }
