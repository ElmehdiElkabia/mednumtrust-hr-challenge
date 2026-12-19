"""Turn a table into text that keeps every value next to its column name."""
from __future__ import annotations

from itertools import zip_longest


def table_text(rows: list[list[str]]) -> str:
    """One line per row: "Grade: G5 | Statut: Cadre | Minimum annuel brut (€): 46 000".

    Each line can be understood alone, so a small model does not have to count columns.
    The first row is the header.
    """
    rows = [[" ".join((cell or "").split()) for cell in row] for row in rows]
    rows = [row for row in rows if any(row)]
    if len(rows) < 2:
        return " | ".join(cell for row in rows for cell in row if cell)
    header, *body = rows
    header = [name.rstrip(" :") for name in header]
    lines = []
    for row in body:
        pairs = [f"{name}: {value}" if name else value
                 for name, value in zip_longest(header, row, fillvalue="") if value]
        lines.append(" | ".join(pairs))
    return "\n".join(lines)
