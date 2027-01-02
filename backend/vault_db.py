"""Persistent In-App Remix Vault & Handoff Store (SQLite WAL, Cloudflare D1-ready schema)."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DB_PATH = PROJECT_ROOT / "data" / "billing.db"
_LOCK = threading.Lock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    with _LOCK:
        with _connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS vault_items (
                    id TEXT PRIMARY KEY,
                    category TEXT NOT NULL,
                    name TEXT NOT NULL,
                    tags_json TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    asset_id TEXT,
                    thumb_url TEXT,
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_vault_cat ON vault_items(category, created_at DESC)")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS remix_handoffs (
                    id TEXT PRIMARY KEY,
                    payload_json TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                )
                """
            )
            conn.commit()


def _row_to_item(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "category": str(row["category"]),
        "name": str(row["name"]),
        "tags": json.loads(row["tags_json"] or "[]"),
        "payload": json.loads(row["payload_json"] or "{}"),
        "asset_id": row["asset_id"],
        "thumb_url": row["thumb_url"],
        "created_at": int(row["created_at"]),
    }


def list_items(category: str | None = None, limit: int = 200) -> list[dict[str, Any]]:
    init_db()
    with _LOCK:
        with _connect() as conn:
            if category and category != "all":
                rows = conn.execute(
                    "SELECT * FROM vault_items WHERE category = ? ORDER BY created_at DESC LIMIT ?",
                    (category.strip().lower(), int(limit)),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM vault_items ORDER BY created_at DESC LIMIT ?",
                    (int(limit),),
                ).fetchall()
    return [_row_to_item(r) for r in rows]


def save_item(
    category: str,
    name: str,
    payload: dict[str, Any],
    tags: list[str] | None = None,
    asset_id: str | None = None,
    thumb_url: str | None = None,
    item_id: str | None = None,
) -> dict[str, Any]:
    init_db()
    allowed = {"motion_clips", "music_stems", "cutouts_bgs", "color_presets", "blueprints"}
    cat = (category or "motion_clips").strip().lower()
    if cat not in allowed:
        cat = "motion_clips"
    vid = (item_id or "").strip() or f"vlt_{uuid.uuid4().hex[:10]}"
    clean_name = (name or "Saved Layer").strip()[:120]
    clean_tags = [str(t).strip()[:32] for t in (tags or []) if str(t).strip()][:10]
    now = int(time.time())
    with _LOCK:
        with _connect() as conn:
            conn.execute(
                """
                INSERT INTO vault_items (id, category, name, tags_json, payload_json, asset_id, thumb_url, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    category=excluded.category,
                    name=excluded.name,
                    tags_json=excluded.tags_json,
                    payload_json=excluded.payload_json,
                    asset_id=excluded.asset_id,
                    thumb_url=excluded.thumb_url
                """,
                (vid, cat, clean_name, json.dumps(clean_tags), json.dumps(payload or {}), asset_id, thumb_url, now),
            )
            conn.commit()
    return {
        "id": vid,
        "category": cat,
        "name": clean_name,
        "tags": clean_tags,
        "payload": payload or {},
        "asset_id": asset_id,
        "thumb_url": thumb_url,
        "created_at": now,
    }


def delete_item(item_id: str) -> bool:
    init_db()
    with _LOCK:
        with _connect() as conn:
            cur = conn.execute("DELETE FROM vault_items WHERE id = ?", (item_id,))
            conn.commit()
            return cur.rowcount > 0


def save_remix_handoff(payload: dict[str, Any]) -> dict[str, Any]:
    init_db()
    hid = f"rmx_{uuid.uuid4().hex[:10]}"
    now = int(time.time())
    with _LOCK:
        with _connect() as conn:
            conn.execute(
                "INSERT INTO remix_handoffs (id, payload_json, created_at) VALUES (?, ?, ?)",
                (hid, json.dumps(payload or {}), now),
            )
            conn.commit()
    return {"id": hid, "created_at": now}


def get_remix_handoff(handoff_id: str) -> dict[str, Any] | None:
    init_db()
    with _LOCK:
        with _connect() as conn:
            row = conn.execute("SELECT * FROM remix_handoffs WHERE id = ?", (handoff_id,)).fetchone()
    if not row:
        return None
    return {
        "id": str(row["id"]),
        "payload": json.loads(row["payload_json"] or "{}"),
        "created_at": int(row["created_at"]),
    }
