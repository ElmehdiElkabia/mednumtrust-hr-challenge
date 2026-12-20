"""Ingest the SharePoint export into PostgreSQL. Run: .venv/bin/python scripts/ingest_documents.py

Safe to run again: unchanged documents are skipped and changed ones are replaced.
"""
from __future__ import annotations

import sys
from pathlib import Path

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

import psycopg  # noqa: E402

from config import get_settings  # noqa: E402
from ingestion.models import IngestionError  # noqa: E402
from ingestion.pipeline import IngestionReport, ingest  # noqa: E402


def show(report: IngestionReport) -> None:
    settings = get_settings()
    print(f"Embedding model: {settings.embedding_model}   chunking: {settings.chunk_strategy}\n")
    for label, value in (
        ("Documents discovered", report.discovered),
        ("Documents processed", report.processed),
        ("Archived (metadata only)", report.archived),
        ("Unchanged, skipped", report.skipped),
        ("Pages extracted", f"{report.pages} ({report.ocr_pages} with OCR)"),
        ("Chunks created", report.chunks),
        ("Embeddings generated", report.embeddings_created),
        ("Embeddings reused", report.embeddings_reused),
        ("Failures", len(report.failures)),
        ("Processing time", f"{report.seconds:.1f} s"),
    ):
        print(f"  {label:<26}{value}")
    for source_id, message in report.warnings:
        print(f"  note: {source_id}: {message}")
    for source_id, reason in report.failures:
        print(f"  FAILED: {source_id}: {reason}")


def main() -> int:
    try:
        report = ingest()
    except IngestionError as exc:
        print(f"Ingestion stopped: {exc}")
        return 1
    except psycopg.Error as exc:
        # Connection messages can contain the user name and host, so only the class is shown.
        print(f"Ingestion stopped: database error ({type(exc).__name__}). Is the database running?")
        return 1
    show(report)
    return 1 if report.failures else 0


if __name__ == "__main__":
    sys.exit(main())
