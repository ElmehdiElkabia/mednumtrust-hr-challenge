"""Offline OCR (French and English) with the Tesseract engine that ships inside PyMuPDF.

Nothing to install on the system: the same Python package and the two language files in tessdata/
work on macOS and in a Linux container.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from ingestion.models import IngestionError

TESSDATA = Path(__file__).resolve().parent / "tessdata"
LANGUAGES = "fra+eng"
DPI = 300
DARK = 170  # gray level under which a pixel counts as ink
# A straight run of ink longer than 1/4 inch is a ruled line: letters are never that long.
RULED_LINE = re.compile(b"\x01{%d,}" % (DPI // 4))
PUNCTUATION = {"-", ":", "%", "€", "&", "+", "/", "•"}
FRENCH_FIRST = re.compile(r"^ler$")  # "1er janvier" is often read as "ler janvier"


@dataclass(frozen=True)
class Word:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float


def _without_ruled_lines(gray: pymupdf.Pixmap) -> pymupdf.Pixmap:
    """Erase table borders. Tesseract takes a bordered table for a picture and skips all its text."""
    width, height, pixels = gray.width, gray.height, bytes(gray.samples)
    ink = pixels.translate(bytes(level < DARK for level in range(256)))
    cleaned = bytearray(pixels)
    for y in range(height):
        for run in RULED_LINE.finditer(ink, y * width, (y + 1) * width):
            cleaned[run.start():run.end()] = b"\xff" * (run.end() - run.start())
    for x in range(width):
        for run in RULED_LINE.finditer(ink[x::width]):
            cleaned[x + run.start() * width:x + run.end() * width:width] = b"\xff" * (run.end() - run.start())
    result = pymupdf.Pixmap(pymupdf.csGRAY, width, height, bytes(cleaned), False)
    result.set_dpi(DPI, DPI)
    return result


def _read(image: pymupdf.Pixmap, area: pymupdf.Rect) -> list[Word]:
    """Run Tesseract and convert the positions to page coordinates."""
    try:
        with pymupdf.open("pdf", image.pdfocr_tobytes(language=LANGUAGES, tessdata=str(TESSDATA))) as result:
            scale = area.width / result[0].rect.width
            found = result[0].get_text("words")
    except (RuntimeError, ValueError) as exc:
        raise IngestionError(f"OCR failed ({type(exc).__name__})") from None
    return [Word(FRENCH_FIRST.sub("1er", text), area.x0 + x0 * scale, area.y0 + y0 * scale,
                 area.x0 + x1 * scale, area.y0 + y1 * scale)
            for x0, y0, x1, y1, text, *_ in found
            if any(c.isalnum() for c in text) or text in PUNCTUATION]


def _letters(words: list[Word]) -> int:
    return sum(len(word.text) for word in words if len(word.text) > 2)


def recognize(page: pymupdf.Page, area: pymupdf.Rect) -> list[Word]:
    """Words printed in one area of the page, in page coordinates."""
    missing = [name for name in LANGUAGES.split("+") if not (TESSDATA / f"{name}.traineddata").is_file()]
    if missing:
        raise IngestionError(f"OCR language files missing: {', '.join(missing)}")
    gray = page.get_pixmap(dpi=DPI, clip=area, colorspace=pymupdf.csGRAY, alpha=False)
    # Tesseract returns nothing for a one-channel pixmap, so both versions go back to RGB.
    as_printed = _read(pymupdf.Pixmap(pymupdf.csRGB, gray), area)
    without_lines = _read(pymupdf.Pixmap(pymupdf.csRGB, _without_ruled_lines(gray)), area)
    # Erasing the lines recovers bordered tables but adds noise around drawings,
    # so it is used only when it really finds more text.
    return without_lines if _letters(without_lines) > 1.05 * _letters(as_printed) else as_printed
