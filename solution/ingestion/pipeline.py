"""Ingest the whole manifest. Running it again only touches what changed."""
from __future__ import annotations

import hashlib
import json
import time
from collections import Counter
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import psycopg
from pgvector import Vector

from config import get_settings
from ingestion import storage
from ingestion.chunker import embedding_text, make_chunks
from ingestion.html_parser import parse_html
from ingestion.loader import SHAREPOINT_DIR, load_document, read_manifest
from ingestion.models import Chunk, IngestionError, ParsedDocument, SourceDocument
from ingestion.pdf_parser import parse_pdf
from ingestion.sanitizer import sanitize
from tools.vector_tools import EmbeddingError, embed_texts

# Increase it when a parser, the sanitizer or a chunker changes, so that every document is processed again.
PIPELINE_VERSION = 2
EMBEDDING_BATCH = 16


@dataclass
class IngestionReport:
    discovered: int = 0
    processed: int = 0
    archived: int = 0
    skipped: int = 0
    pages: int = 0
    ocr_pages: int = 0
    chunks: int = 0
    embeddings_created: int = 0
    embeddings_reused: int = 0
    failures: list[tuple[str, str]] = field(default_factory=list)
    warnings: list[tuple[str, str]] = field(default_factory=list)
    seconds: float = 0.0


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def content_hash(document: SourceDocument) -> str:
    """Changes when the file, its manifest entry, its permissions or the way we process it changes."""
    settings = get_settings()
    parts: dict[str, Any] = {
        "file": _sha256(document.path.read_bytes()) if document.path.is_file() else None,
        "title": document.title, "version": document.version, "status": document.status,
        "modified": document.modified_at.isoformat(), "file_type": document.file_type,
        "language": document.language, "roles": document.allowed_roles, "metadata": document.metadata,
        "pipeline": PIPELINE_VERSION, "model": settings.embedding_model,
        "chunking": [settings.chunk_strategy, settings.chunk_max_tokens, settings.chunk_overlap_tokens],
    }
    return _sha256(json.dumps(parts, sort_keys=True, ensure_ascii=False).encode())


def parse(document: SourceDocument) -> ParsedDocument:
    try:
        return parse_html(document.path) if document.file_type == "html" else parse_pdf(document.path)
    except IngestionError:
        raise
    except Exception as exc:
        # A damaged file can fail anywhere in the libraries. It must not stop the other documents.
        raise IngestionError(f"the file cannot be parsed ({type(exc).__name__})") from None


def extract_chunks(document: SourceDocument) -> tuple[list[Chunk], ParsedDocument, list[str]]:
    """File -> blocks -> sanitized blocks -> chunks. Also returns why blocks were dropped."""
    settings = get_settings()
    parsed = parse(document)
    blocks, dropped = sanitize(parsed.blocks)
    chunks = make_chunks(blocks, settings.chunk_strategy, settings.chunk_max_tokens, settings.chunk_overlap_tokens)
    if not chunks:
        raise IngestionError("no text left after extraction and cleaning")
    return chunks, parsed, dropped


def _embed_missing(texts: dict[str, str], known: dict[str, Vector], dimension: int) -> dict[str, Vector]:
    """Embed the texts (hash -> text) that have no stored vector yet, in batches."""
    missing = [key for key in texts if key not in known]
    created: dict[str, Vector] = {}
    for start in range(0, len(missing), EMBEDDING_BATCH):
        batch = missing[start:start + EMBEDDING_BATCH]
        vectors = embed_texts([texts[key] for key in batch])
        if any(len(vector) != dimension for vector in vectors):
            raise IngestionError(f"the embedding model gives {len(vectors[0])} dimensions, the database expects "
                                 f"{dimension}: the vector table must be recreated for this model")
        created.update((key, Vector(vector)) for key, vector in zip(batch, vectors))
    return created


def _ingest_published(conn: psycopg.Connection, document: SourceDocument, metadata: dict[str, Any],
                      dimension: int, report: IngestionReport) -> None:
    model = get_settings().embedding_model
    chunks, parsed, dropped = extract_chunks(document)

    hashes = [_sha256(embedding_text(document.title, chunk).encode()) for chunk in chunks]
    texts = {key: embedding_text(document.title, chunk) for key, chunk in zip(hashes, chunks)}
    known = storage.stored_vectors(conn, document.source_id, model)
    created = _embed_missing(texts, known, dimension)
    vectors = {**known, **created}

    chunks = [replace(chunk, metadata={**chunk.metadata, "text_hash": key}) for key, chunk in zip(hashes, chunks)]
    metadata |= {"chunk_count": len(chunks), "pages": parsed.pages, "ocr_pages": parsed.ocr_pages,
                 "hidden_text_removed": parsed.hidden_removed, "injections_removed": dropped}
    # Everything slow or fragile is done: the transaction only writes.
    storage.save_document(conn, document, metadata, chunks, [vectors[key] for key in hashes], model)

    report.processed += 1
    report.pages += parsed.pages
    report.ocr_pages += len(parsed.ocr_pages)
    report.chunks += len(chunks)
    report.embeddings_created += len(created)
    report.embeddings_reused += len(texts) - len(created)
    if parsed.hidden_removed:
        report.warnings.append((document.source_id, f"hidden text removed: {parsed.hidden_removed}"))
    if dropped:
        report.warnings.append((document.source_id, f"suspicious passages removed: {', '.join(dropped)}"))


def _ingest_one(conn: psycopg.Connection, document: SourceDocument, stored: storage.StoredDocument | None,
                dimension: int, report: IngestionReport) -> None:
    digest = content_hash(document)
    if stored and stored.complete and stored.status == document.status and stored.content_hash == digest:
        report.skipped += 1
        return
    metadata = {**document.metadata, "language": document.language,
                "allowed_roles": list(document.allowed_roles), "content_hash": digest, "chunk_count": 0}
    if document.status == "published":
        if not document.allowed_roles:
            report.warnings.append((document.source_id, "no access rule for this library: visible to nobody"))
        _ingest_published(conn, document, metadata, dimension, report)
    else:
        # Archived and draft documents keep their metadata only: no text, nothing to retrieve.
        storage.save_document(conn, document, metadata, [], [], get_settings().embedding_model)
        report.archived += 1


def ingest_manifest(conn: psycopg.Connection, root: Path) -> IngestionReport:
    start = time.perf_counter()
    report = IngestionReport()
    model = get_settings().embedding_model
    entries = read_manifest(root)
    report.discovered = len(entries)
    published = Counter(e.get("source_id") for e in entries if e.get("status") == "published")
    if not published:
        # Otherwise the last step would archive the whole knowledge base because of a bad export.
        raise IngestionError("The manifest has no published document.")

    stored = storage.stored_documents(conn, model)
    dimension = storage.column_dimension(conn)
    for entry in entries:
        source_id = str(entry.get("source_id") or "(no source_id)")
        try:
            if published[entry.get("source_id")] > 1:
                raise IngestionError("published more than once in the manifest")
            document = load_document(entry, root)
            _ingest_one(conn, document, stored.get((document.source_id, document.version)), dimension, report)
        except (IngestionError, EmbeddingError) as exc:
            report.failures.append((source_id, str(exc)))
        except psycopg.Error as exc:
            # The message could contain document text.
            report.failures.append((source_id, f"database error ({type(exc).__name__})"))

    # Read again: the loop above may already have archived some of them.
    for (source_id, version), current in storage.stored_documents(conn, model).items():
        if current.status == "published" and source_id not in published:
            storage.archive_document(conn, source_id, version)
            report.archived += 1
            report.warnings.append((source_id, "no longer published in the manifest: archived"))
    report.seconds = time.perf_counter() - start
    return report


def ingest(root: Path = SHAREPOINT_DIR) -> IngestionReport:
    with storage.writer_connection() as conn:
        return ingest_manifest(conn, root)
