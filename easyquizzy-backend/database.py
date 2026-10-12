import psycopg2
import os
from dotenv import load_dotenv

load_dotenv()


def get_db():
    conn = psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        database=os.getenv("DB_NAME", "easyquizzy"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASSWORD", ""),
        # Supabase needs SSL; local Postgres works with "prefer"
        sslmode=os.getenv("DB_SSLMODE", "prefer"),
        connect_timeout=10,
    )
    try:
        yield conn
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()