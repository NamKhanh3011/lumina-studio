"""Thread-safe SQLite store for unified Lumina Studio Lifetime VIP passes."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = PROJECT_ROOT / "data" / "billing.db"
LIFETIME_SECONDS = 100 * 365 * 86400  # 3153600000s (permanent lifetime unlock)

_DB_LOCK = threading.Lock()


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db(db_path: Path | None = None) -> None:
    with _DB_LOCK:
        with _connect(db_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS vip_passes (
                    token TEXT PRIMARY KEY,
                    email TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    expires_at INTEGER NOT NULL,
                    amount_cents INTEGER NOT NULL DEFAULT 199,
                    mode TEXT NOT NULL DEFAULT 'sandbox',
                    exports_count INTEGER NOT NULL DEFAULT 0
                )
                """
            )
            conn.commit()


def create_pass(
    email: str = "guest@luminastudio.app",
    amount_cents: int = 199,
    mode: str = "sandbox",
    duration_seconds: int = LIFETIME_SECONDS,
    db_path: Path | None = None,
) -> dict[str, Any]:
    now = int(time.time())
    expires_at = now + max(60, int(duration_seconds))
    token = "ls_" + secrets.token_urlsafe(24)
    clean_email = (email or "guest@luminastudio.app").strip()[:120]
    clean_mode = (mode or "sandbox").strip().lower()[:32]

    with _DB_LOCK:
        with _connect(db_path) as conn:
            conn.execute(
                """
                INSERT INTO vip_passes (token, email, created_at, expires_at, amount_cents, mode, exports_count)
                VALUES (?, ?, ?, ?, ?, ?, 0)
                """,
                (token, clean_email, now, expires_at, int(amount_cents), clean_mode),
            )
            conn.commit()

    return {
        "pass_token": token,
        "token": token,
        "email": clean_email,
        "created_at": now,
        "expires_at": expires_at,
        "remaining_seconds": max(0, expires_at - now),
        "amount_cents": int(amount_cents),
        "mode": clean_mode,
        "plan": "Lumina Studio Lifetime All-Access VIP ($1.99 — Photo 4K + Vocal 24-Bit)",
    }


def verify_pass(token: str, db_path: Path | None = None) -> dict[str, Any]:
    tok = (token or "").strip()
    if not tok:
        return {"valid": False, "expires_at": None, "remaining_seconds": 0, "exports_count": 0, "email": ""}

    with _DB_LOCK:
        with _connect(db_path) as conn:
            row = conn.execute(
                "SELECT token, email, expires_at, exports_count FROM vip_passes WHERE token = ?",
                (tok,),
            ).fetchone()

    if row is None:
        return {"valid": False, "expires_at": None, "remaining_seconds": 0, "exports_count": 0, "email": ""}

    now = int(time.time())
    expires_at = int(row["expires_at"])
    remaining = max(0, expires_at - now)
    return {
        "valid": remaining > 0,
        "expires_at": expires_at,
        "remaining_seconds": remaining,
        "exports_count": int(row["exports_count"] or 0),
        "email": str(row["email"] or ""),
    }


def claim_recent_paid_pass(email: str, db_path: Path | None = None) -> dict[str, Any] | None:
    clean_email = (email or "").strip().lower()
    if not clean_email:
        return None
    now = int(time.time())
    with _DB_LOCK:
        with _connect(db_path) as conn:
            row = conn.execute(
                """
                SELECT token, email, expires_at, exports_count
                FROM vip_passes
                WHERE LOWER(email) = ? AND mode IN ('live_paid', 'webhook') AND expires_at > ?
                ORDER BY created_at DESC LIMIT 1
                """,
                (clean_email, now),
            ).fetchone()
    if row is None:
        return None
    expires_at = int(row["expires_at"])
    return {
        "ok": True,
        "pass_token": str(row["token"]),
        "expires_at": expires_at,
        "remaining_seconds": max(0, expires_at - now),
        "exports_count": int(row["exports_count"] or 0),
        "email": str(row["email"] or clean_email),
    }


def increment_export(token: str, db_path: Path | None = None) -> None:
    tok = (token or "").strip()
    if not tok:
        return
    with _DB_LOCK:
        with _connect(db_path) as conn:
            conn.execute(
                "UPDATE vip_passes SET exports_count = exports_count + 1 WHERE token = ?",
                (tok,),
            )
            conn.commit()


def get_stats(db_path: Path | None = None) -> dict[str, Any]:
    now = int(time.time())
    with _DB_LOCK:
        with _connect(db_path) as conn:
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS total_passes,
                    COALESCE(SUM(CASE WHEN expires_at > ? THEN 1 ELSE 0 END), 0) AS active_passes,
                    COALESCE(SUM(amount_cents), 0) AS total_cents,
                    COALESCE(SUM(exports_count), 0) AS total_exports
                FROM vip_passes
                """,
                (now,),
            ).fetchone()

    return {
        "total_passes": int(row["total_passes"] or 0),
        "active_passes": int(row["active_passes"] or 0),
        "revenue_usd": round(float(row["total_cents"] or 0) / 100.0, 2),
        "total_vip_exports": int(row["total_exports"] or 0),
    }


def verify_webhook_signature(payload_bytes: bytes, signature_header: str, secret: str) -> bool:
    if not signature_header or not secret:
        return False
    provided = signature_header.strip()
    if provided.lower().startswith("sha256="):
        provided = provided[7:].strip()
    expected = hmac.new(secret.encode("utf-8"), payload_bytes, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.lower(), provided.lower())
