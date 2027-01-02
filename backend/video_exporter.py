"""FFmpeg-backed Video MP4 Exporter & Audio Extraction helpers via imageio-ffmpeg."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path


def get_ffmpeg_exe() -> str:
    """Return bundled imageio-ffmpeg binary path or system ffmpeg on PATH."""
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    sys_exe = shutil.which("ffmpeg")
    if sys_exe:
        return sys_exe
    raise RuntimeError("FFmpeg is not installed. Run: pip install imageio-ffmpeg")


def ffmpeg_available() -> bool:
    try:
        get_ffmpeg_exe()
        return True
    except Exception:
        return False


def has_audio_stream(video_path: Path) -> bool:
    """Detect if a media file contains an audio stream by inspecting ffmpeg -i stderr."""
    try:
        ffmpeg = get_ffmpeg_exe()
        res = subprocess.run(
            [ffmpeg, "-hide_banner", "-i", str(video_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=15,
            check=False,
        )
        info = res.stderr.decode("utf-8", errors="ignore")
        return "Audio:" in info
    except Exception:
        return False


def extract_audio_wav(video_path: Path) -> tuple[bool, bytes]:
    """Extract PCM 16-bit 44.1kHz stereo WAV from a video file if an audio track exists."""
    if not has_audio_stream(video_path):
        return False, b""
    ffmpeg = get_ffmpeg_exe()
    with tempfile.TemporaryDirectory() as td:
        out_wav = Path(td) / "extracted.wav"
        cmd = [
            ffmpeg,
            "-y",
            "-i",
            str(video_path),
            "-vn",
            "-acodec",
            "pcm_s16le",
            "-ar",
            "44100",
            "-ac",
            "2",
            str(out_wav),
        ]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False)
        if res.returncode != 0 or not out_wav.is_file() or out_wav.stat().st_size <= 44:
            return False, b""
        return True, out_wav.read_bytes()


def transcode_to_mp4(
    raw_bytes: bytes,
    width: int = 0,
    height: int = 0,
    fps: int = 30,
    bitrate_mbps: float = 8.0,
) -> bytes:
    """Transcode uploaded WebM/MP4/MOV blob into universal H.264 + AAC .mp4 with faststart."""
    if not raw_bytes:
        raise ValueError("Empty video payload.")
    ffmpeg = get_ffmpeg_exe()
    target_fps = max(12, min(60, int(fps or 30)))
    br_k = max(800, min(40000, int(round(float(bitrate_mbps or 8.0) * 1000))))

    with tempfile.TemporaryDirectory() as td:
        in_path = Path(td) / "input.webm"
        out_path = Path(td) / "output.mp4"
        in_path.write_bytes(raw_bytes)

        filters: list[str] = []
        if width >= 64 and height >= 64:
            ew = width if width % 2 == 0 else width - 1
            eh = height if height % 2 == 0 else height - 1
            filters.append(f"scale={ew}:{eh}:flags=lanczos")
        else:
            # Ensure even dims for libx264 yuv420p
            filters.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")

        cmd = [
            ffmpeg,
            "-y",
            "-i",
            str(in_path),
            "-vf",
            ",".join(filters),
            "-r",
            str(target_fps),
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-b:v",
            f"{br_k}k",
            "-maxrate",
            f"{int(br_k * 1.4)}k",
            "-bufsize",
            f"{int(br_k * 2.0)}k",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
            str(out_path),
        ]
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240, check=False)
        if res.returncode != 0 or not out_path.is_file():
            err_tail = res.stderr.decode("utf-8", errors="ignore")[-450:]
            raise RuntimeError(f"FFmpeg MP4 transcode failed: {err_tail}")
        return out_path.read_bytes()
