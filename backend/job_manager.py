"""Async ThreadPool Job Manager for heavy video AI inpainting & cutout jobs."""

from __future__ import annotations

import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

PROJECT_ROOT = Path(__file__).resolve().parent.parent
JOBS_DIR = (PROJECT_ROOT / "data" / "jobs").resolve()
MAX_SAVED_ASSETS = 30

_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="lumina-ai-job")
_lock = threading.Lock()
_jobs: dict[str, dict[str, Any]] = {}


def _prune_old_assets() -> None:
    try:
        JOBS_DIR.mkdir(parents=True, exist_ok=True)
        files = sorted(
            [p for p in JOBS_DIR.iterdir() if p.is_file() and p.suffix.lower() in (".mp4", ".webm", ".wav")],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        for old in files[MAX_SAVED_ASSETS:]:
            try:
                old.unlink()
            except OSError:
                pass
    except OSError:
        pass


def submit_job(
    kind: str,
    worker_fn: Callable[[Callable[[int, str], None], Path], dict[str, Any]],
    output_ext: str = "mp4",
    meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Queue an async AI video processing job and return initial job status."""
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    _prune_old_assets()

    job_id = uuid.uuid4().hex[:14]
    out_filename = f"{kind}_{job_id}.{output_ext.lstrip('.')}"
    out_path = JOBS_DIR / out_filename

    record: dict[str, Any] = {
        "job_id": job_id,
        "kind": kind,
        "status": "queued",
        "progress": 0,
        "message": "Queued for processing…",
        "output_filename": out_filename,
        "output_url": None,
        "result": None,
        "error": None,
        "meta": meta or {},
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    with _lock:
        _jobs[job_id] = record

    def update_progress(pct: int, msg: str) -> None:
        with _lock:
            rec = _jobs.get(job_id)
            if rec:
                rec["progress"] = max(0, min(100, int(pct)))
                rec["message"] = str(msg)
                rec["updated_at"] = time.time()

    def _runner() -> None:
        with _lock:
            rec = _jobs.get(job_id)
            if rec:
                rec["status"] = "running"
                rec["progress"] = 2
                rec["message"] = "Starting local AI video pipeline…"
                rec["updated_at"] = time.time()
        try:
            result = worker_fn(update_progress, out_path)
            with _lock:
                rec = _jobs.get(job_id)
                if rec:
                    rec["status"] = "done"
                    rec["progress"] = 100
                    rec["message"] = "Completed"
                    rec["output_url"] = f"../api/jobs/assets/{out_filename}"
                    rec["result"] = result
                    rec["updated_at"] = time.time()
        except Exception as exc:
            try:
                if out_path.exists():
                    out_path.unlink()
            except OSError:
                pass
            with _lock:
                rec = _jobs.get(job_id)
                if rec:
                    rec["status"] = "error"
                    rec["error"] = str(exc)
                    rec["message"] = f"Failed: {exc}"
                    rec["updated_at"] = time.time()

    _executor.submit(_runner)
    return dict(record)


def register_prebuilt_job(
    job_id: str,
    kind: str,
    output_filename: str,
    result: dict[str, Any],
    meta: dict[str, Any] | None = None,
    message: str = "Ready — Flagship Demo Showcase",
) -> dict[str, Any]:
    """Register a pre-rendered completed demo job so it is retrievable via /api/jobs."""
    JOBS_DIR.mkdir(parents=True, exist_ok=True)
    now = time.time()
    record: dict[str, Any] = {
        "job_id": job_id,
        "kind": kind,
        "status": "done",
        "progress": 100,
        "message": message,
        "output_filename": output_filename,
        "output_url": f"../api/jobs/assets/{output_filename}",
        "result": result,
        "error": None,
        "meta": meta or {},
        "created_at": now,
        "updated_at": now,
    }
    with _lock:
        _jobs[job_id] = record
    return dict(record)


def list_jobs() -> list[dict[str, Any]]:
    with _lock:
        items = [dict(v) for v in _jobs.values()]
    items.sort(key=lambda j: j.get("created_at", 0), reverse=True)
    return items


def get_job(job_id: str) -> dict[str, Any] | None:
    with _lock:
        rec = _jobs.get(job_id)
        return dict(rec) if rec else None


def resolve_asset(filename: str) -> Path | None:
    """Safely resolve a generated job asset filename inside data/jobs."""
    safe_name = Path(filename).name
    if not safe_name or safe_name != filename:
        return None
    target = (JOBS_DIR / safe_name).resolve()
    try:
        target.relative_to(JOBS_DIR)
    except ValueError:
        return None
    if not target.is_file():
        return None
    return target
