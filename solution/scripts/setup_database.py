"""Administrator setup for the database. Safe to re-run.

  .venv/bin/python scripts/setup_database.py --credentials-only   # create secrets, then start the database
  .venv/bin/python scripts/setup_database.py                      # load data, roles, permissions, vector tables

Uses the administrator account from .env.admin. The chatbot itself never does.

  python scripts/setup_database.py --from-environment             # in a container: every secret comes from
                                                                  # the environment, no file is written
"""
from __future__ import annotations

import argparse
import os
import re
import secrets
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Callable

import psycopg
from psycopg import sql

SOLUTION_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = SOLUTION_DIR.parent
sys.path.insert(0, str(SOLUTION_DIR))

from check_environment import safe  # noqa: E402

SCHEMA_SQL = REPO_DIR / "data" / "hris" / "schema.sql"
REFERENCE_DB = REPO_DIR / "data" / "hris" / "mednumtrust_hr.db"
LOADER = REPO_DIR / "scripts" / "load_postgres.py"
# The agent schema lives apart from database/migrations, which the platform init job owns.
MIGRATIONS = SOLUTION_DIR / "database" / "agent"

# Role names are fixed in the SQL migrations.
READER_ROLE = "chatbot_ro"
WRITER_ROLE = "knowledge_writer"
VIEW_OWNER_ROLE = "hr_view_owner"
MEMORY_ROLE = "chat_memory"
ROLE_ATTRIBUTES = "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT"


class SetupError(Exception):
    pass


def step(message: str) -> None:
    print(f"- {message}")


# --- Credentials ---

def fill_env_file(path: Path, values: dict[str, Callable[[], str]]) -> list[str]:
    """Set each key only when it is missing or empty. Existing values, comments and order are kept."""
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    created = []
    for key, make_value in values.items():
        index = next((i for i, line in enumerate(lines)
                      if not line.lstrip().startswith("#") and line.partition("=")[0].strip() == key), None)
        if index is not None and lines[index].partition("=")[2].strip():
            continue
        new_line = f"{key}={make_value()}"
        if index is None:
            lines.append(new_line)
        else:
            lines[index] = new_line
        created.append(key)
    if created or not path.exists():
        path.touch(mode=0o600, exist_ok=True)
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    os.chmod(path, 0o600)
    return created


def new_password() -> str:
    return secrets.token_urlsafe(32)


def ensure_credentials() -> None:
    env_file = SOLUTION_DIR / ".env"
    if not env_file.exists():
        raise SetupError(".env not found: copy .env.example to .env first")
    created = fill_env_file(env_file, {"DB_PASSWORD": new_password, "DB_MEMORY_PASSWORD": new_password})
    created += fill_env_file(SOLUTION_DIR / ".env.admin", {
        "DB_ADMIN_USER": lambda: "postgres",
        "DB_ADMIN_PASSWORD": new_password,
        "DB_WRITER_USER": lambda: WRITER_ROLE,
        "DB_WRITER_PASSWORD": new_password,
    })
    step("credentials: created " + ", ".join(created) if created else "credentials: already present")


# --- HR tables ---

def hr_table_names() -> list[str]:
    return re.findall(r"CREATE TABLE\s+(\w+)", SCHEMA_SQL.read_text(encoding="utf-8"))


def reference_counts(tables: list[str]) -> dict[str, int]:
    # Read-only: the supplied reference file must never change.
    with sqlite3.connect(f"file:{REFERENCE_DB}?mode=ro", uri=True) as db:
        return {t: db.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables}


def postgres_counts(conn: psycopg.Connection, tables: list[str]) -> dict[str, int]:
    return {t: conn.execute(sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(t))).fetchone()[0]
            for t in tables}


def application_tables(conn: psycopg.Connection) -> set[str]:
    rows = conn.execute(
        "SELECT table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE'"
        " AND table_schema NOT IN ('pg_catalog', 'information_schema') AND table_schema NOT LIKE 'pg\\_%'"
    ).fetchall()
    return {r[0] for r in rows}


def run_loader(host: str, port: int, dbname: str, user: str, password: str) -> None:
    # No password in the URL: it would show in the process list. libpq reads PGPASSWORD instead.
    url = f"postgresql://{user}@{host}:{port}/{dbname}"
    result = subprocess.run([sys.executable, str(LOADER), "--url", url],
                            env={**os.environ, "PGPASSWORD": password},
                            capture_output=True, text=True, timeout=300)
    if result.returncode != 0:
        # Only the error class: PostgreSQL details can quote a row with personal data.
        error = re.search(r"^(psycopg\.[\w.]+|\w+Error)\b", result.stderr, re.MULTILINE)
        raise SetupError(f"supplied loader failed: {error.group(1) if error else 'unknown error'}")


def ensure_hr_tables(conn: psycopg.Connection, host: str, port: int, dbname: str, user: str, password: str) -> None:
    expected = hr_table_names()
    existing = application_tables(conn)
    missing = [t for t in expected if t not in existing]
    if not existing:
        step("HR tables: none found, running the supplied loader")
        run_loader(host, port, dbname, user, password)
    elif not missing:
        step("HR tables: all present, no reload")
    else:
        # The supplied loader starts with DROP TABLE ... CASCADE, so it is never run on a partial database.
        raise SetupError(f"database has unexpected tables (HR tables missing: {', '.join(missing)}); nothing changed")
    compare_counts(conn, expected)


def compare_counts(conn: psycopg.Connection, tables: list[str]) -> None:
    reference, actual = reference_counts(tables), postgres_counts(conn, tables)
    wrong = [f"{t} ({actual[t]} != {reference[t]})" for t in tables if actual[t] != reference[t]]
    if wrong:
        raise SetupError("row counts differ from the reference: " + ", ".join(wrong))
    step(f"HR tables: {len(tables)} tables, {sum(actual.values())} rows, same as the reference")


# --- Roles ---

def ensure_role(conn: psycopg.Connection, name: str, password: str | None) -> None:
    exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (name,)).fetchone()
    can_login = password is not None
    attributes = ("LOGIN CONNECTION LIMIT 20 " if can_login else "NOLOGIN ") + ROLE_ATTRIBUTES
    verb = "ALTER" if exists else "CREATE"
    conn.execute(sql.SQL(f"{verb} ROLE {{}} {attributes}").format(sql.Identifier(name)))
    if password is not None:
        # Send a SCRAM verifier instead of the plain password, so the password never reaches the server log.
        verifier = conn.pgconn.encrypt_password(password.encode(), name.encode(), b"scram-sha-256").decode()
        conn.execute(sql.SQL("ALTER ROLE {} PASSWORD {}").format(sql.Identifier(name), sql.Literal(verifier)))


# --- Migrations ---

def run_migration(conn: psycopg.Connection, filename: str, replacements: dict[str, str] | None = None) -> None:
    text = (MIGRATIONS / filename).read_text(encoding="utf-8")
    for placeholder, value in (replacements or {}).items():
        # Plain replace, not str.format: the SQL contains literal braces.
        text = text.replace(placeholder, value)
    with conn.transaction():
        conn.execute(text)
    step(f"migration {filename}: done")


def current_vector_dimension(conn: psycopg.Connection) -> int | None:
    row = conn.execute(
        "SELECT a.atttypmod FROM pg_attribute a WHERE a.attrelid = to_regclass('public.embeddings')"
        " AND a.attname = 'embedding' AND NOT a.attisdropped"
    ).fetchone()
    return row[0] if row else None


def checked_dimension(conn: psycopg.Connection) -> int:
    """Dimension of the configured embedding model, refused when the stored vectors have another one."""
    from tools.vector_tools import EmbeddingError, embedding_dimension

    try:
        dimension = embedding_dimension()
    except EmbeddingError as exc:
        raise SetupError(f"cannot measure the embedding dimension: {exc}") from None
    existing = current_vector_dimension(conn)
    if existing is not None and existing != dimension:
        raise SetupError(
            f"embeddings table uses {existing} dimensions but the model gives {dimension}: "
            "changing the model means re-embedding into a new table; nothing changed")
    return dimension


# --- Main ---

def setup(from_environment: bool = False) -> None:
    from config import DatabaseSetupSettings, get_settings

    if not from_environment:
        ensure_credentials()
    settings, admin = get_settings(), DatabaseSetupSettings()
    if settings.db_user != READER_ROLE or admin.db_writer_user != WRITER_ROLE:
        raise SetupError(f"role names are fixed by the migrations: use {READER_ROLE} and {WRITER_ROLE}")
    if not settings.db_password.get_secret_value():
        raise SetupError("DB_PASSWORD is empty")

    password = admin.db_admin_password.get_secret_value()
    with psycopg.connect(host=settings.db_host, port=settings.db_port, dbname=settings.db_name,
                         user=admin.db_admin_user, password=password,
                         connect_timeout=settings.db_connect_timeout, autocommit=True) as conn:
        step(f"connected to {settings.db_name} as the administrator")
        # Before any change: a missing or different model must not leave the database half configured.
        dimension = checked_dimension(conn)
        run_migration(conn, "001_enable_vector.sql")
        ensure_hr_tables(conn, settings.db_host, settings.db_port, settings.db_name, admin.db_admin_user, password)
        ensure_role(conn, READER_ROLE, settings.db_password.get_secret_value())
        ensure_role(conn, WRITER_ROLE, admin.db_writer_password.get_secret_value())
        ensure_role(conn, VIEW_OWNER_ROLE, None)
        ensure_role(conn, MEMORY_ROLE, settings.db_memory_password.get_secret_value())
        step("roles: chatbot_ro, knowledge_writer, hr_view_owner, chat_memory ready")
        # One transaction: 002 resets every permission and 003 gives the document tables theirs back.
        with conn.transaction():
            run_migration(conn, "002_permissions.sql")
            run_migration(conn, "003_vector_storage.sql", {"{embedding_dimension}": str(dimension)})
            run_migration(conn, "004_hr_views.sql")
            run_migration(conn, "005_conversation.sql")
            run_migration(conn, "006_team_statistics.sql")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--credentials-only", action="store_true", help="create missing secrets and stop")
    parser.add_argument("--from-environment", action="store_true",
                        help="take every secret from the environment and write no file (containers)")
    args = parser.parse_args()
    try:
        if args.credentials_only:
            ensure_credentials()
        else:
            setup(from_environment=args.from_environment)
    except SetupError as exc:
        print(f"ERROR: {exc}")
        return 1
    except Exception as exc:
        print(f"ERROR: {safe(exc)}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
