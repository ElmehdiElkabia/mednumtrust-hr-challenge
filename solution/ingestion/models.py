"""Data passed between the ingestion steps."""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal


class IngestionError(RuntimeError):
    """One document cannot be ingested. The others can still go on."""


@dataclass(frozen=True)
class SourceDocument:
    """One entry of the SharePoint manifest."""
    source_id: str
    title: str
    version: str
    status: Literal["published", "archived", "draft"]
    modified_at: dt.date
    file_type: str
    language: str
    path: Path
    allowed_roles: tuple[str, ...]
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Block:
    """A heading, a paragraph or a whole table, in reading order."""
    kind: Literal["heading", "paragraph", "table"]
    text: str
    page: int | None = None
    level: int = 0  # headings only, 1 is the document title


@dataclass
class ParsedDocument:
    blocks: list[Block]
    pages: int
    hidden_removed: int = 0  # pieces of text a human reader could not see
    ocr_pages: list[int] = field(default_factory=list)


@dataclass(frozen=True)
class Chunk:
    content: str
    page: int | None
    section: str | None
    metadata: dict[str, Any] = field(default_factory=dict)
