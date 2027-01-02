"""Shared Media Asset Store (SQLite WAL metadata + disk binaries in data/assets/)."""

from __future__ import annotations

import json
import mimetypes
import re
import sqlite3
import subprocess
import threading
import time
import uuid
import wave
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image

from .video_exporter import get_ffmpeg_exe

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = PROJECT_ROOT / "data" / "billing.db"
ASSETS_DIR = (PROJECT_ROOT / "data" / "assets").resolve()
THUMBS_DIR = (ASSETS_DIR / "thumbs").resolve()

_LOCK = threading.Lock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    with _LOCK:
        with _connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS media_assets (
                    id TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    name TEXT NOT NULL,
                    source_module TEXT NOT NULL,
                    mime_type TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    thumb_filename TEXT,
                    size_bytes INTEGER NOT NULL,
                    metadata_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_media_assets_kind ON media_assets(kind, created_at DESC)")
            conn.commit()


def _ext_for_mime(mime_type: str, filename: str, kind: str) -> str:
    suf = Path(filename or "").suffix.lower()
    if suf in {".png", ".jpg", ".jpeg", ".webp", ".wav", ".mp3", ".ogg", ".m4a", ".aac", ".mp4", ".webm", ".mov", ".json", ".srt"}:
        return suf
    guessed = mimetypes.guess_extension(mime_type.split(";")[0].strip()) or ""
    if guessed:
        return guessed
    return {"image": ".png", "audio": ".wav", "video": ".mp4"}.get(kind, ".bin")


def _compute_audio_peaks_from_pcm16(pcm: np.ndarray, num_bars: int = 120) -> list[float]:
    if pcm.size == 0:
        return []
    mono = pcm.astype(np.float32) / 32768.0
    block = max(1, len(mono) // num_bars)
    peaks: list[float] = []
    max_p = 1e-4
    for i in range(num_bars):
        seg = mono[i * block : min(len(mono), (i + 1) * block)]
        if seg.size == 0:
            peaks.append(0.0)
        else:
            p = float(np.max(np.abs(seg)))
            peaks.append(p)
            if p > max_p:
                max_p = p
    return [round(p / max_p, 3) for p in peaks]


def _probe_audio_metadata(file_path: Path) -> dict[str, Any]:
    meta: dict[str, Any] = {"duration_sec": 0.0, "sample_rate": 44100, "channels": 2, "peaks": []}
    if file_path.suffix.lower() == ".wav":
        try:
            with wave.open(str(file_path), "rb") as wf:
                sr = wf.getframerate()
                ch = wf.getnchannels()
                nf = wf.getnframes()
                sw = wf.getsampwidth()
                meta["sample_rate"] = sr
                meta["channels"] = ch
                meta["duration_sec"] = round(nf / max(1, sr), 3)
                raw = wf.readframes(min(nf, sr * 60))
                if sw == 2 and raw:
                    arr = np.frombuffer(raw, dtype=np.int16)
                    if ch > 1:
                        arr = arr.reshape(-1, ch)[:, 0]
                    meta["peaks"] = _compute_audio_peaks_from_pcm16(arr)
                return meta
        except Exception:
            pass
    try:
        ffmpeg = get_ffmpeg_exe()
        res = subprocess.run(
            [ffmpeg, "-hide_banner", "-i", str(file_path), "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "16000", "pipe:1"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
            check=False,
        )
        info = res.stderr.decode("utf-8", errors="ignore")
        m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", info)
        if m:
            meta["duration_sec"] = round(int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)), 3)
        if res.stdout:
            arr = np.frombuffer(res.stdout, dtype=np.int16)
            if meta["duration_sec"] <= 0:
                meta["duration_sec"] = round(len(arr) / 16000.0, 3)
            meta["peaks"] = _compute_audio_peaks_from_pcm16(arr)
    except Exception:
        pass
    return meta


def _extract_image_meta_and_thumb(file_path: Path, thumb_path: Path) -> dict[str, Any]:
    meta: dict[str, Any] = {"width": 0, "height": 0, "aspect": ""}
    try:
        with Image.open(file_path) as im:
            w, h = im.size
            meta["width"] = int(w)
            meta["height"] = int(h)
            ratio = w / max(1, h)
            if abs(ratio - 9 / 16) < 0.08:
                meta["aspect"] = "9:16"
            elif abs(ratio - 16 / 9) < 0.12:
                meta["aspect"] = "16:9"
            elif abs(ratio - 1.0) < 0.08:
                meta["aspect"] = "1:1"
            elif abs(ratio - 4 / 5) < 0.08:
                meta["aspect"] = "4:5"
            else:
                meta["aspect"] = f"{w}:{h}"
            thumb = im.copy()
            thumb.thumbnail((360, 360))
            if thumb.mode not in ("RGB", "RGBA"):
                thumb = thumb.convert("RGBA" if "A" in thumb.mode else "RGB")
            thumb.save(thumb_path, format="PNG")
    except Exception:
        pass
    return meta


def _extract_video_meta_and_thumb(file_path: Path, thumb_path: Path) -> dict[str, Any]:
    meta: dict[str, Any] = {"width": 0, "height": 0, "fps": 24.0, "duration_sec": 0.0}
    cap = cv2.VideoCapture(str(file_path))
    if not cap.isOpened():
        return meta
    try:
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 24.0)
        frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        meta["width"] = w
        meta["height"] = h
        meta["fps"] = round(fps, 2)
        meta["duration_sec"] = round(frames / max(1.0, fps), 3) if frames > 0 else 0.0
        ok, fr = cap.read()
        if ok and fr is not None:
            sc = min(1.0, 360.0 / max(1, max(fr.shape[:2])))
            sm = cv2.resize(fr, (max(16, int(fr.shape[1] * sc)), max(16, int(fr.shape[0] * sc))), interpolation=cv2.INTER_AREA)
            cv2.imwrite(str(thumb_path), sm)
    finally:
        cap.release()
    return meta


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    meta = {}
    try:
        meta = json.loads(row["metadata_json"] or "{}")
    except Exception:
        meta = {}
    aid = str(row["id"])
    thumb_name = row["thumb_filename"]
    return {
        "id": aid,
        "kind": str(row["kind"]),
        "name": str(row["name"]),
        "source_module": str(row["source_module"]),
        "mime_type": str(row["mime_type"]),
        "size_bytes": int(row["size_bytes"]),
        "url": f"../api/assets/{aid}/file",
        "thumb_url": f"../api/assets/{aid}/thumb" if thumb_name else None,
        "metadata": meta,
        "created_at": int(row["created_at"]),
    }


def save_asset(
    data_bytes: bytes,
    name: str,
    kind: str,
    mime_type: str,
    source_module: str = "upload",
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    if not data_bytes:
        raise ValueError("Cannot save empty asset.")
    clean_kind = kind.strip().lower()
    if clean_kind not in {"image", "audio", "video", "subtitle"}:
        clean_kind = "image" if mime_type.startswith("image/") else "audio" if mime_type.startswith("audio/") else "video"

    ts = time.strftime("%Y%m%d")
    aid = f"ast_{ts}_{uuid.uuid4().hex[:8]}"
    ext = _ext_for_mime(mime_type, name, clean_kind)
    filename = f"{aid}{ext}"
    file_path = ASSETS_DIR / filename
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    file_path.write_bytes(data_bytes)

    thumb_filename: str | None = None
    extracted: dict[str, Any] = {}
    thumb_path = THUMBS_DIR / f"{aid}.png"
    if clean_kind == "image":
        extracted = _extract_image_meta_and_thumb(file_path, thumb_path)
        if thumb_path.is_file():
            thumb_filename = thumb_path.name
    elif clean_kind == "video":
        extracted = _extract_video_meta_and_thumb(file_path, thumb_path)
        if thumb_path.is_file():
            thumb_filename = thumb_path.name
    elif clean_kind == "audio":
        extracted = _probe_audio_metadata(file_path)

    merged_meta = {**extracted, **(metadata or {})}
    now = int(time.time())
    clean_name = (name or filename).strip()[:140]
    clean_src = (source_module or "upload").strip()[:32]
    clean_mime = (mime_type or mimetypes.guess_type(filename)[0] or "application/octet-stream").split(";")[0].strip()

    with _LOCK:
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO media_assets (id, kind, name, source_module, mime_type, filename, thumb_filename, size_bytes, metadata_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (aid, clean_kind, clean_name, clean_src, clean_mime, filename, thumb_filename, len(data_bytes), json.dumps(merged_meta), now),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM media_assets WHERE id = ?", (aid,)).fetchone()
    return _row_to_dict(row)


def list_assets(kind: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    lim = max(1, min(300, int(limit or 100)))
    with _LOCK:
        with _connect() as conn:
            if kind and kind.strip().lower() in {"image", "audio", "video", "subtitle"}:
                rows = conn.execute(
                    "SELECT * FROM media_assets WHERE kind = ? ORDER BY created_at DESC LIMIT ?",
                    (kind.strip().lower(), lim),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM media_assets ORDER BY created_at DESC LIMIT ?",
                    (lim,),
                ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_asset(asset_id: str) -> dict[str, Any] | None:
    with _LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT * FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
    return _row_to_dict(row) if row else None


def get_asset_file_path(asset_id: str) -> Path | None:
    with _LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT filename FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
    if not row:
        return None
    p = (ASSETS_DIR / Path(str(row["filename"])).name).resolve()
    try:
        p.relative_to(ASSETS_DIR)
    except ValueError:
        return None
    return p if p.is_file() else None


def get_asset_thumb_path(asset_id: str) -> Path | None:
    with _LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT thumb_filename FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
    if not row or not row["thumb_filename"]:
        return None
    p = (THUMBS_DIR / Path(str(row["thumb_filename"])).name).resolve()
    try:
        p.relative_to(THUMBS_DIR)
    except ValueError:
        return None
    return p if p.is_file() else None


def delete_asset(asset_id: str) -> bool:
    with _LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT filename, thumb_filename FROM media_assets WHERE id = ?", (asset_id,)).fetchone()
            if not row:
                return False
            conn.execute("DELETE FROM media_assets WHERE id = ?", (asset_id,))
            conn.commit()
    try:
        fp = ASSETS_DIR / Path(str(row["filename"])).name
        if fp.is_file():
            fp.unlink()
    except OSError:
        pass
    if row["thumb_filename"]:
        try:
            tp = THUMBS_DIR / Path(str(row["thumb_filename"])).name
            if tp.is_file():
                tp.unlink()
        except OSError:
            pass
    return True
