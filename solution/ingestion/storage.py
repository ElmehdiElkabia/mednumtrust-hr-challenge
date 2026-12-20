"""Write documents, chunks and embeddings as knowledge_writer. The HR tables are out of its reach."""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

import psycopg
from pgvector import Vector
from pgvector.psycopg import register_vector
from psycopg.types.json import Jsonb

from config import DatabaseSetupSettings, get_settings
from ingestion.models import Chunk, IngestionError, SourceDocument

_LOCK_KEY = 7_204_115  # any constant: two ingestions must not run at the same time


@dataclass(frozen=True)
class StoredDocument:
    status: str
    content_hash: str
    complete: bool  # every chunk has an embedding of the current model


@contextmanager
def writer_connection() -> Iterator[psycopg.Connection]:
    """Autocommit connection: each document is saved in its own explicit transaction."""
    settings, secrets = get_settings(), DatabaseSetupSettings()
    with psycopg.connect(host=settings.db_host, port=settings.db_port, dbname=settings.db_name,
                         user=secrets.db_writer_user, password=secrets.db_writer_password.get_secret_value(),
                         connect_timeout=settings.db_connect_timeout, autocommit=True,
                         application_name="mnt_ingestion") as conn:
        register_vector(conn)
        if not conn.execute("SELECT pg_try_advisory_lock(%s)", (_LOCK_KEY,)).fetchone()[0]:
            raise IngestionError("Another ingestion is already running.")
        yield conn


def column_dimension(conn: psycopg.Connection) -> int:
    """Size of the vector column, as created by setup_database.py."""
    return conn.execute("SELECT atttypmod FROM pg_attribute"
                        " WHERE attrelid = 'public.embeddings'::regclass AND attname = 'embedding'").fetchone()[0]


def stored_documents(conn: psycopg.Connection, embedding_model: str) -> dict[tuple[str, str], StoredDocument]:
    """Documents written by this pipeline (others have no content_hash), by source_id and version."""
    rows = conn.execute(
        "SELECT d.source_id, d.version, d.status, d.metadata ->> 'content_hash',"
        "       count(e.id) = (d.metadata ->> 'chunk_count')::int"
        " FROM documents d"
        " LEFT JOIN document_chunks c ON c.document_id = d.id"
        " LEFT JOIN embeddings e ON e.chunk_id = c.id AND e.embedding_model = %s"
        " WHERE d.metadata ? 'content_hash' GROUP BY d.id",
        (embedding_model,),
    ).fetchall()
    return {(source_id, version): StoredDocument(status, content_hash, complete)
            for source_id, version, status, content_hash, complete in rows}


def stored_vectors(conn: psycopg.Connection, source_id: str, embedding_model: str) -> dict[str, Vector]:
    """Embeddings already computed for this document, by hash of the embedded text."""
    return dict(conn.execute(
        "SELECT c.metadata ->> 'text_hash', e.embedding"
        " FROM embeddings e JOIN document_chunks c ON c.id = e.chunk_id"
        " JOIN documents d ON d.id = c.document_id"
        " WHERE d.source_id = %s AND e.embedding_model = %s AND c.metadata ? 'text_hash'",
        (source_id, embedding_model),
    ).fetchall())


def _archive(conn: psycopg.Connection, source_id: str, version: str) -> None:
    """Keep the row for version tracking and delete the text, so it can never be retrieved."""
    document_id = conn.execute(
        "UPDATE documents SET status = 'archived', metadata = metadata || '{\"chunk_count\": 0}'"
        " WHERE source_id = %s AND version = %s RETURNING id", (source_id, version)).fetchone()[0]
    conn.execute("DELETE FROM document_chunks WHERE document_id = %s", (document_id,))


def archive_document(conn: psycopg.Connection, source_id: str, version: str) -> None:
    with conn.transaction():
        _archive(conn, source_id, version)


def save_document(conn: psycopg.Connection, document: SourceDocument, metadata: dict[str, Any],
                  chunks: list[Chunk], vectors: list[Vector], embedding_model: str) -> None:
    """Replace one document completely, or change nothing if any statement fails."""
    with conn.transaction():
        if document.status == "published":
            # A new version takes over: only one version of a source may be published.
            older = conn.execute(
                "SELECT version FROM documents WHERE source_id = %s AND version <> %s AND status = 'published'",
                (document.source_id, document.version)).fetchall()
            for (version,) in older:
                _archive(conn, document.source_id, version)
        document_id = conn.execute(
            "INSERT INTO documents (source_id, title, file_type, version, status, modified_at, metadata)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s)"
            " ON CONFLICT (source_id, version) DO UPDATE SET title = excluded.title,"
            " file_type = excluded.file_type, status = excluded.status,"
            " modified_at = excluded.modified_at, metadata = excluded.metadata"
            " RETURNING id",
            (document.source_id, document.title, document.file_type, document.version, document.status,
             document.modified_at, Jsonb(metadata)),
        ).fetchone()[0]
        # Embeddings go with their chunks (ON DELETE CASCADE).
        conn.execute("DELETE FROM document_chunks WHERE document_id = %s", (document_id,))
        for index, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True)):
            chunk_id = conn.execute(
                "INSERT INTO document_chunks (document_id, content, chunk_index, page_number, section, metadata)"
                " VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                (document_id, chunk.content, index, chunk.page, chunk.section, Jsonb(chunk.metadata)),
            ).fetchone()[0]
            conn.execute("INSERT INTO embeddings (chunk_id, embedding, embedding_model) VALUES (%s, %s, %s)",
                         (chunk_id, vector, embedding_model))
