"""Read the SharePoint manifest and decide who may read each document."""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path
from typing import Any

from config import BASE_DIR
from ingestion.models import IngestionError, SourceDocument

SHAREPOINT_DIR = BASE_DIR.parent / "data" / "sharepoint"
MANIFEST_NAME = "sharepoint_manifest.json"
STATUSES = ("published", "archived", "draft")
SUFFIXES = {"pdf": ".pdf", "pdf-scan": ".pdf", "pdf-image": ".pdf", "html": ".html"}

EVERYONE = ("employee", "manager", "hr_admin")

# The manifest has no permission field, so access is decided per SharePoint library.
# These five hold company-wide documents ("Usage interne", "Diffusion : tous salariés").
# A library that is not listed here gives an empty role list, and the database then shows
# the document to nobody until someone adds the library on purpose.
LIBRARY_ROLES: dict[tuple[str, str], tuple[str, ...]] = {
    ("RH", "Politiques RH"): EVERYONE,
    ("RH", "Accords collectifs"): EVERYONE,
    ("Finance", "Procédures"): EVERYONE,
    ("Direction", "Documents de référence"): EVERYONE,
    ("Intranet", "Pages du site"): EVERYONE,
}


def read_manifest(root: Path = SHAREPOINT_DIR) -> list[dict[str, Any]]:
    try:
        entries = json.loads((root / MANIFEST_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise IngestionError(f"The manifest cannot be read ({type(exc).__name__}).") from None
    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries):
        raise IngestionError("The manifest must be a list of documents.")
    return entries


def load_document(entry: dict[str, Any], root: Path = SHAREPOINT_DIR) -> SourceDocument:
    """Validate one manifest entry. Raises IngestionError when it cannot be trusted."""
    required = ("source_id", "title", "version", "status", "modified", "file_type")
    missing = [name for name in required if not str(entry.get(name) or "").strip()]
    if missing:
        raise IngestionError(f"missing manifest fields: {', '.join(missing)}")
    if entry["status"] not in STATUSES:
        raise IngestionError("unknown status")
    if entry["file_type"] not in SUFFIXES:
        raise IngestionError("unsupported file type")

    root = root.resolve()
    path = (root / entry["source_id"]).resolve()
    if not path.is_relative_to(root):
        raise IngestionError("the path leaves the SharePoint folder")
    if path.suffix.lower() != SUFFIXES[entry["file_type"]]:
        raise IngestionError("the file extension does not match the file type")
    # Archived documents only keep their metadata, so their file may be gone.
    if entry["status"] == "published" and not path.is_file():
        raise IngestionError("file not found")
    try:
        modified_at = dt.date.fromisoformat(entry["modified"])
    except ValueError:
        raise IngestionError("invalid modified date") from None

    return SourceDocument(
        source_id=entry["source_id"],
        title=entry["title"],
        version=str(entry["version"]),
        status=entry["status"],
        modified_at=modified_at,
        file_type=entry["file_type"],
        language=entry.get("language") or "fr",
        path=path,
        allowed_roles=LIBRARY_ROLES.get((entry.get("site"), entry.get("library")), ()),
        metadata={name: entry[name] for name in ("site", "library", "author") if entry.get(name)},
    )
