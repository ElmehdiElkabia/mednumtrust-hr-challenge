"""Copy the definitions taught by HR into the Obsidian vault hr_brain, as notes a person can read.

PostgreSQL stays the source of truth: the assistant never reads these notes.
"""
from __future__ import annotations

import datetime as dt
import logging
import re
from pathlib import Path

from config import get_settings
from guardrails import fold, plain_text

log = logging.getLogger(__name__)

FEEDBACK_FOLDER = "40-validated-feedback"
HEADER = """---
type: definition
status: validated
source: HR feedback
---
# {term}

Back to [[Validated feedback]].
"""


def _one_line(text: str) -> str:
    """A line break could start a heading or another block in the note."""
    return " ".join(plain_text(text).split())


def write_definition(folder: Path, term: str, definition: str, day: dt.date) -> Path:
    """Add the definition at the end of the note of this term. What is already written never changes."""
    # The term is typed by a user: only letters, digits and dashes may reach the file name.
    name = re.sub(r"[\W_]+", "-", fold(term)).strip("-") or "term"
    path = folder / f"{name}.md"
    definition = _one_line(definition)
    text = path.read_text(encoding="utf-8") if path.exists() else ""
    if text.rstrip().endswith(f"\n\n{definition}"):
        return path  # sent twice
    with path.open("a", encoding="utf-8") as note:
        if not text:
            note.write(HEADER.format(term=_one_line(term)))
        note.write(f"\n## Validated by HR on {day.isoformat()}\n\n{definition}\n")
    return path


def save_definition(term: str, definition: str) -> None:
    """A problem with the vault must not lose the feedback, which is already in PostgreSQL."""
    settings = get_settings()
    if not settings.obsidian_enabled:
        return
    try:
        write_definition(settings.obsidian_vault_path / FEEDBACK_FOLDER, term, definition, dt.date.today())
    except (OSError, UnicodeError) as exc:
        log.warning("definition not copied to the vault: %s", type(exc).__name__)
