"""
database.py - connection POOL for the app backend.

Before: every request opened a brand-new Postgres connection (slow, and it can hit Supabase's
connection limit when many students are online). Now a small pool is reused.

How it behaves:
  * get_db() still works exactly like before (`db=Depends(get_db)`, db.cursor(), db.commit() ...).
  * The real connection is taken from the pool only when the request first touches the database,
    and goes back when the request ends. A request that only waits for the Admin Console to wake up
    does not hold a connection while it waits.
  * Before a connection is handed out it is pinged. Supabase / the pooler close idle connections, so
    a dead one is thrown away and replaced instead of failing the request.
  * If all connections are busy, a request waits (up to DB_POOL_WAIT_SECONDS) and then gets a clean
    503 "server busy" instead of a crash.

.env (all optional):
  DB_POOL_MAX=8            max connections THIS server keeps open (Supabase free has a small limit)
  DB_POOL_WAIT_SECONDS=15
"""
import logging
import os
import threading

import psycopg2
from dotenv import load_dotenv
from fastapi import HTTPException
from psycopg2 import pool as pg_pool

load_dotenv()
log = logging.getLogger("database")

DB_POOL_MIN = int(os.getenv("DB_POOL_MIN", "1"))
DB_POOL_MAX = max(1, int(os.getenv("DB_POOL_MAX", "8")))
POOL_WAIT_SECONDS = float(os.getenv("DB_POOL_WAIT_SECONDS", "15"))

_pool = None
_pool_lock = threading.Lock()
_slots = threading.BoundedSemaphore(DB_POOL_MAX)


def _connect_kwargs() -> dict:
    return dict(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        database=os.getenv("DB_NAME", "easyquizzy"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", ""),
        # Supabase needs SSL; local Postgres works with "prefer"
        sslmode=os.getenv("DB_SSLMODE", "prefer"),
        connect_timeout=10,
        # lets the OS notice a half-dead connection sooner
        keepalives=1,
        keepalives_idle=30,
        keepalives_interval=10,
        keepalives_count=3,
    )


def _get_pool():
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                # the pool itself is created on the first request that needs the database
                _pool = pg_pool.ThreadedConnectionPool(max(0, DB_POOL_MIN), DB_POOL_MAX, **_connect_kwargs())
    return _pool


def _is_alive(conn) -> bool:
    if conn.closed:
        return False
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT 1")
        conn.rollback()
        return True
    except Exception:
        return False


def acquire():
    """Returns a healthy pooled connection (blocks up to POOL_WAIT_SECONDS when all are busy)."""
    if not _slots.acquire(timeout=POOL_WAIT_SECONDS):
        raise HTTPException(status_code=503, detail="Server is busy. Please try again in a moment.")
    try:
        p = _get_pool()
        for _ in range(3):
            conn = p.getconn()
            if _is_alive(conn):
                return conn
            p.putconn(conn, close=True)  # dead: throw it away, the next getconn() opens a fresh one
        raise RuntimeError("could not get a healthy connection")
    except HTTPException:
        _slots.release()
        raise
    except Exception as e:
        _slots.release()
        log.error("Database connection failed: %s", e)
        raise HTTPException(status_code=503, detail="Database is not reachable right now. Please try again in a moment.")


def release(conn, broken: bool = False):
    try:
        if not broken and not conn.closed:
            conn.rollback()
            try:
                conn.autocommit = False  # never leak a changed setting to the next request
            except Exception:
                broken = True
        _get_pool().putconn(conn, close=broken or bool(conn.closed))
    except Exception as e:
        log.warning("Could not return connection to pool: %s", e)
    finally:
        _slots.release()


class _LazyConn:
    """Looks like a psycopg2 connection; the real one is taken from the pool on first use."""

    def __init__(self):
        object.__setattr__(self, "_conn", None)
        object.__setattr__(self, "_broken", False)

    def _get(self):
        if self._conn is None:
            object.__setattr__(self, "_conn", acquire())
        return self._conn

    def cursor(self, *a, **k):
        return self._get().cursor(*a, **k)

    def commit(self):
        if self._conn is not None:
            self._conn.commit()

    def rollback(self):
        if self._conn is not None and not self._conn.closed:
            self._conn.rollback()

    def mark_broken(self):
        object.__setattr__(self, "_broken", True)

    def release(self):
        conn = self._conn
        if conn is not None:
            object.__setattr__(self, "_conn", None)
            release(conn, broken=self._broken)

    def __getattr__(self, name):
        return getattr(self._get(), name)

    def __setattr__(self, name, value):
        if name.startswith("_"):
            object.__setattr__(self, name, value)
        else:
            setattr(self._get(), name, value)


def get_db():
    lazy = _LazyConn()
    try:
        yield lazy
    except (psycopg2.OperationalError, psycopg2.InterfaceError):
        lazy.mark_broken()  # this connection is not trustworthy: close it instead of reusing it
        raise
    except Exception:
        lazy.rollback()
        raise
    finally:
        lazy.release()


def close_pool():
    global _pool
    if _pool is not None:
        _pool.closeall()
        _pool = None