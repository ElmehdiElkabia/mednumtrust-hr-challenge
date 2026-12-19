"""PostgreSQL access for the chatbot: one shared pool, read-only, identity set per transaction."""
from __future__ import annotations

import logging
import time
from contextlib import contextmanager
from functools import lru_cache
from threading import Lock
from typing import Any, Iterator

import psycopg
from pgvector.psycopg import register_vector
from psycopg import errors
from psycopg_pool import ConnectionPool, PoolTimeout

from auth import UserContext
from config import get_settings

log = logging.getLogger(__name__)
_pool_lock = Lock()


class DatabaseError(RuntimeError):
    """Database failure with a message that is safe to show to a user."""


def _safe_error(exc: Exception) -> DatabaseError:
    # Log the class and SQLSTATE only: messages can contain SQL text or parameter values.
    log.warning("database error: %s sqlstate=%s", type(exc).__name__, getattr(exc, "sqlstate", None))
    if isinstance(exc, errors.QueryCanceled):
        message = "The database query timed out."
    elif isinstance(exc, (errors.InsufficientPrivilege, errors.ReadOnlySqlTransaction)):
        message = "This database operation is not permitted."
    elif isinstance(exc, (psycopg.OperationalError, PoolTimeout)):
        message = "The database is unavailable."
    else:
        message = "The database query failed."
    return DatabaseError(message)


def _configure(conn: psycopg.Connection) -> None:
    register_vector(conn)
    conn.commit()
    # Must be set while the connection is idle. Every transaction on it is then read-only.
    conn.read_only = True


def _reset(conn: psycopg.Connection) -> None:
    # Called when a connection goes back to the pool: a stray session-level SET
    # must never reach the next user.
    conn.execute("RESET ALL")
    conn.commit()


@lru_cache
def _open_pool() -> ConnectionPool:
    settings = get_settings()
    password = settings.db_password.get_secret_value()
    if not password:
        log.error("DB_PASSWORD is empty: run scripts/setup_database.py --credentials-only")
        raise DatabaseError("The database is not configured.")
    pool = ConnectionPool(
        kwargs={
            "host": settings.db_host,
            "port": settings.db_port,
            "dbname": settings.db_name,
            "user": settings.db_user,
            "password": password,
            "connect_timeout": settings.db_connect_timeout,
            "application_name": "mnt_rh_assistant",
            "options": f"-c statement_timeout={settings.db_statement_timeout_ms}",
        },
        min_size=settings.db_pool_min_size,
        max_size=settings.db_pool_max_size,
        timeout=settings.db_connect_timeout,
        configure=_configure,
        reset=_reset,
        open=False,
    )
    try:
        pool.open(wait=True, timeout=settings.db_connect_timeout)
    except Exception as exc:
        pool.close()
        raise _safe_error(exc) from None
    return pool


def get_pool() -> ConnectionPool:
    # lru_cache alone would let two threads open two pools on first use.
    with _pool_lock:
        return _open_pool()


@contextmanager
def transaction(user: UserContext | None = None) -> Iterator[psycopg.Connection]:
    """Borrow a read-only connection for one transaction.

    With a user, the identity is stored with set_config(..., true): it is transaction-local,
    so it disappears at commit or rollback and cannot leak to the next borrower.
    """
    try:
        with get_pool().connection() as conn:
            if user is not None:
                conn.execute(
                    "SELECT set_config('app.employee_id', %s, true), set_config('app.user_role', %s, true)",
                    (str(user.employee_id), user.role),
                )
            yield conn
    except (psycopg.Error, PoolTimeout) as exc:
        raise _safe_error(exc) from None


def check_health() -> dict[str, Any]:
    try:
        start = time.perf_counter()
        with transaction() as conn:
            row = conn.execute(
                "SELECT version(), (SELECT extversion FROM pg_extension WHERE extname = 'vector'),"
                " current_user, current_setting('is_superuser')"
            ).fetchone()
        return {
            "connected": True,
            "postgres_version": row[0].split(",")[0],
            "pgvector_version": row[1],
            "role": row[2],
            "is_superuser": row[3] == "on",
            "latency_ms": round((time.perf_counter() - start) * 1000, 1),
        }
    except DatabaseError as exc:
        return {"connected": False, "error": str(exc)}


def close_pool() -> None:
    with _pool_lock:
        if _open_pool.cache_info().currsize:
            _open_pool().close()
        _open_pool.cache_clear()
