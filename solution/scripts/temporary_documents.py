"""Temporary test documents with real embeddings, shared by the demo and the verification script."""
from __future__ import annotations

import sys
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

import psycopg  # noqa: E402
from psycopg.types.json import Jsonb  # noqa: E402
from pgvector import Vector  # noqa: E402
from pgvector.psycopg import register_vector  # noqa: E402

from config import DatabaseSetupSettings, get_settings  # noqa: E402
from tools.vector_tools import embed_texts  # noqa: E402


TEST_PREFIX = "__phase2_test__/"


def _insert_document(conn: psycopg.Connection, prefix: str, doc: dict[str, Any], vector: list[float]) -> None:
    metadata = {"test": True}
    if "allowed_roles" in doc:
        metadata["allowed_roles"] = doc["allowed_roles"]
    doc_id = conn.execute(
        "INSERT INTO documents (source_id, title, file_type, version, status, metadata)"
        " VALUES (%s, %s, 'test', '1', %s, %s) RETURNING id",
        (prefix + doc["name"], doc["title"], doc.get("status", "published"), Jsonb(metadata)),
    ).fetchone()[0]
    chunk_id = conn.execute(
        "INSERT INTO document_chunks (document_id, content, chunk_index, page_number, section)"
        " VALUES (%s, %s, 0, 1, %s) RETURNING id",
        (doc_id, doc["content"], doc.get("section")),
    ).fetchone()[0]
    conn.execute(
        "INSERT INTO embeddings (chunk_id, embedding, embedding_model) VALUES (%s, %s, %s)",
        (chunk_id, Vector(vector), doc.get("embedding_model", get_settings().embedding_model)),
    )


def _delete_with_prefix(conn: psycopg.Connection, prefix: str) -> None:
    # starts_with, not LIKE: the prefix is matched literally.
    conn.execute("DELETE FROM documents WHERE starts_with(source_id, %s)", (prefix,))
    conn.commit()
    remaining = conn.execute(
        "SELECT count(*) FROM documents WHERE starts_with(source_id, %s)", (prefix,)).fetchone()[0]
    if remaining:
        raise RuntimeError(f"{remaining} temporary documents were not removed")


@contextmanager
def temporary_documents(documents: list[dict[str, Any]]) -> Iterator[str]:
    """Insert test documents as knowledge_writer and remove them on exit.

    Each document is a dict: name, title, content, and optionally allowed_roles, status, section,
    embedding_model. Yields the source_id prefix; a document's source_id is prefix + name.
    """
    settings, admin = get_settings(), DatabaseSetupSettings()
    prefix = f"{TEST_PREFIX}{uuid.uuid4()}/"
    vectors = embed_texts([d["content"] for d in documents])
    with psycopg.connect(host=settings.db_host, port=settings.db_port, dbname=settings.db_name,
                         user=admin.db_writer_user, password=admin.db_writer_password.get_secret_value(),
                         connect_timeout=settings.db_connect_timeout) as conn:
        register_vector(conn)
        # Leftovers of a run that was killed before its cleanup.
        conn.execute("DELETE FROM documents WHERE starts_with(source_id, %s) AND created_at < now() - interval '1 hour'",
                     (TEST_PREFIX,))
        try:
            for doc, vector in zip(documents, vectors):
                _insert_document(conn, prefix, doc, vector)
            conn.commit()
            yield prefix
        finally:
            conn.rollback()
            _delete_with_prefix(conn, prefix)
