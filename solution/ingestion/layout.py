"""Rebuild lines, tables and paragraphs from words or text lines with positions."""
from __future__ import annotations

from dataclasses import dataclass
from statistics import median

from ingestion.models import Block
from ingestion.ocr import Word
from ingestion.tables import table_text


@dataclass(frozen=True)
class Line:
    text: str
    size: float  # font size, or word height for OCR
    x0: float
    y0: float
    y1: float


@dataclass(frozen=True)
class PlacedTable:
    text: str
    y0: float


def _rows(words: list[Word]) -> list[list[Word]]:
    """Group words that sit at the same height. Scans are slightly tilted, so allow half a word height."""
    rows: list[list[Word]] = []
    for word in sorted(words, key=lambda w: w.y0 + w.y1):
        center, height = (word.y0 + word.y1) / 2, word.y1 - word.y0
        if rows:
            row_center = sum(w.y0 + w.y1 for w in rows[-1]) / (2 * len(rows[-1]))
            if abs(center - row_center) < height / 2:
                rows[-1].append(word)
                continue
        rows.append([word])
    return [sorted(row, key=lambda w: w.x0) for row in rows]


def _cells(row: list[Word]) -> list[Line]:
    """Cut a row where the gap between two words is much wider than a space."""
    height = median(w.y1 - w.y0 for w in row)
    groups = [[row[0]]]
    for previous, word in zip(row, row[1:]):
        if word.x0 - previous.x1 > 1.4 * height:
            groups.append([])
        groups[-1].append(word)
    return [Line(" ".join(w.text for w in group), median(w.y1 - w.y0 for w in group),
                 group[0].x0, min(w.y0 for w in group), max(w.y1 for w in group)) for group in groups]


def _aligned(a: list[Line], b: list[Line]) -> bool:
    return len(a) == len(b) > 1 and all(abs(x.x0 - y.x0) < 2 * max(x.size, y.size) for x, y in zip(a, b))


def words_to_lines(words: list[Word]) -> tuple[list[Line], list[PlacedTable]]:
    """Consecutive rows with the same aligned columns form a table. Everything else is a line of text.

    This also suits the boxes of an org chart: the titles of a row of boxes act as column names,
    so "Présidé par le/la DPO" stays attached to "Comité Éthique & IA".
    """
    rows = [_cells(row) for row in _rows(words)]
    lines: list[Line] = []
    tables: list[PlacedTable] = []
    start = 0
    while start < len(rows):
        end = start + 1
        while end < len(rows) and _aligned(rows[end - 1], rows[end]):
            end += 1
        if end - start > 1:
            tables.append(PlacedTable(table_text([[cell.text for cell in row] for row in rows[start:end]]),
                                      rows[start][0].y0))
        else:
            # One lonely character is a speck or a piece of a frame.
            lines.extend(cell for cell in rows[start] if sum(c.isalnum() for c in cell.text) > 1)
        start = end
    return lines, tables


def paragraphs(lines: list[Line], page: int, heading_level: dict[int, int]) -> list[tuple[float, Block]]:
    """Merge lines that follow each other. heading_level maps a line index to its level."""
    placed: list[tuple[float, Block]] = []
    previous: Line | None = None
    for index, line in enumerate(lines):
        level = heading_level.get(index, 0)
        kind = "heading" if level else "paragraph"
        if previous and placed[-1][1].kind == kind and placed[-1][1].level == level \
                and line.y0 - previous.y1 < 0.7 * line.size:
            y0, block = placed[-1]
            joiner = "\n" if line.text.startswith(("- ", "• ")) else " "
            placed[-1] = (y0, Block(kind, block.text + joiner + line.text, page, level))
        else:
            placed.append((line.y0, Block(kind, line.text, page, level)))
        previous = line
    return placed
