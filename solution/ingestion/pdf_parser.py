"""Extract headings, paragraphs and tables from a PDF, page by page. Pictures of text go through OCR."""
from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

import pymupdf

from ingestion.layout import Line, paragraphs, words_to_lines
from ingestion.models import Block, IngestionError, ParsedDocument
from ingestion.ocr import recognize
from ingestion.tables import table_text

pymupdf.no_recommend_layout()  # silences an advertisement printed by find_tables()

MARGIN = 0.06  # part of the page height used by the header, and by the footer
REPEAT_ZONE = 0.12  # lines in this wider zone are dropped when they come back on other pages
MIN_FONT_SIZE = 4  # nobody can read smaller text
MIN_CONTRAST = 40  # difference between text and background, on 255
MIN_IMAGE_AREA = 0.05  # smaller pictures are logos and icons
SCAN_MAX_CHARS = 20  # a page with a picture and less text than this is a scan
VISIBLE_INK = 16 | 32  # MuPDF char_flags: filled or stroked characters
NUMBERED_HEADING = re.compile(r"(article|section|chapitre|annexe|titre)\s+\w{1,4}\b|\d+(\.\d+)*[.)]\s+\w", re.I)


def _spans(page: pymupdf.Page) -> list[tuple[int, dict]]:
    """Text spans with the number of the line they belong to."""
    flags = pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES
    lines = [line for block in page.get_text("dict", flags=flags)["blocks"] for line in block["lines"]]
    return [(number, span) for number, line in enumerate(lines) for span in line["spans"] if span["text"].strip()]


def _is_invisible(page: pymupdf.Page, span: dict) -> bool:
    """White on white, transparent or tiny text: the usual way to hide orders for an AI in a PDF."""
    if span["size"] < MIN_FONT_SIZE or span["alpha"] == 0 or not span["char_flags"] & VISIBLE_INK:
        return True
    if min(span["color"] >> 16, span["color"] >> 8 & 255, span["color"] & 255) < 255 - 2 * MIN_CONTRAST:
        return False  # dark enough to be seen on paper
    pixels = page.get_pixmap(clip=span["bbox"], dpi=144, colorspace=pymupdf.csGRAY, alpha=False).samples
    return not pixels or max(pixels) - min(pixels) < MIN_CONTRAST


def _erase_invisible_text(page: pymupdf.Page) -> int:
    """Delete hidden text from the page in memory, so no later step (tables included) can read it."""
    hidden = [(number, span) for number, span in _spans(page) if _is_invisible(page, span)]
    for _, span in hidden:
        page.add_redact_annot(span["bbox"])
    if hidden:
        page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_NONE)
    return len({number for number, _ in hidden})


def _text_lines(page: pymupdf.Page) -> list[tuple[pymupdf.Rect, Line]]:
    by_line: dict[int, list[dict]] = {}
    for number, span in _spans(page):
        by_line.setdefault(number, []).append(span)
    result = []
    for spans in by_line.values():
        box = pymupdf.Rect(spans[0]["bbox"])
        for span in spans[1:]:
            box |= pymupdf.Rect(span["bbox"])
        text = re.sub(r"\s+", " ", "".join(span["text"] for span in spans)).strip()
        result.append((box, Line(text, round(spans[0]["size"], 1), box.x0, box.y0, box.y1)))
    return sorted(result, key=lambda item: (round(item[1].y0), item[1].x0))


def _pattern(text: str) -> str:
    """"Page 1" and "Page 2" are the same footer."""
    return re.sub(r"\d+", "#", text)


def _repeated_lines(pages: list[list[tuple[pymupdf.Rect, Line]]], height: float) -> set[str]:
    """Lines found near the top or the bottom of several pages."""
    zone = REPEAT_ZONE * height
    seen = Counter(pattern for lines in pages
                   for pattern in {_pattern(line.text) for _, line in lines
                                   if line.y1 < zone or line.y0 > height - zone})
    return {pattern for pattern, count in seen.items() if count > 1}


def _in_margin(line: Line, height: float) -> bool:
    center = (line.y0 + line.y1) / 2
    return center < MARGIN * height or center > (1 - MARGIN) * height


def _scan_headings(lines: list[Line]) -> dict[int, int]:
    """Letter heights are too noisy in a scan, so headings are found by their wording."""
    levels = {}
    for index, line in enumerate(lines):
        if len(line.text) > 90 or line.text.endswith((".", ",", ";")):
            continue
        if NUMBERED_HEADING.match(line.text):
            levels[index] = 2
        elif line.text.isupper() and len(line.text.split()) > 2:
            levels[index] = 1
    return levels


def _ocr_blocks(page: pymupdf.Page, area: pymupdf.Rect, number: int, is_scan: bool) -> list[tuple[float, Block]]:
    lines, tables = words_to_lines(recognize(page, area))
    if is_scan:
        lines = [line for line in lines if not _in_margin(line, page.rect.height)]
    levels = _scan_headings(lines) if is_scan else {}
    return (paragraphs(lines, number, levels)
            + [(table.y0, Block("table", table.text, number)) for table in tables])


def _is_scan(page: pymupdf.Page) -> bool:
    return len(page.get_text().strip()) < SCAN_MAX_CHARS and bool(page.get_images())


def _page_blocks(page: pymupdf.Page, lines: list[tuple[pymupdf.Rect, Line]], number: int,
                 repeated: set[str], levels: dict[float, int]) -> tuple[list[Block], bool]:
    """Blocks of one page in reading order, and whether OCR was needed."""
    if _is_scan(page):
        placed = _ocr_blocks(page, page.rect, number, is_scan=True)
        return [block for _, block in sorted(placed, key=lambda item: item[0])], True

    height = page.rect.height
    tables = page.find_tables().tables
    table_areas = [pymupdf.Rect(table.bbox) for table in tables]
    body = [line for box, line in lines
            if not _in_margin(line, height) and _pattern(line.text) not in repeated
            and not any(area.contains((box.tl + box.br) / 2) for area in table_areas)]
    placed = paragraphs(body, number, {i: levels[line.size] for i, line in enumerate(body) if line.size in levels})
    placed += [(area.y0, Block("table", table_text(table.extract()), number))
               for table, area in zip(tables, table_areas)]

    pictures = [pymupdf.Rect(info["bbox"]) & page.rect for info in page.get_image_info()]
    pictures = [area for area in pictures if area.get_area() > MIN_IMAGE_AREA * page.rect.get_area()]
    for area in pictures:
        # Keep the picture together: its blocks take the position of its top edge.
        blocks = sorted(_ocr_blocks(page, area, number, is_scan=False), key=lambda item: item[0])
        placed += [(area.y0, block) for _, block in blocks]
    return [block for _, block in sorted(placed, key=lambda item: item[0])], bool(pictures)


def _heading_levels(pages: list[list[tuple[pymupdf.Rect, Line]]]) -> dict[float, int]:
    """Font sizes clearly larger than the body text, the largest first."""
    sizes: Counter[float] = Counter()
    for _, line in (item for lines in pages for item in lines):
        sizes[line.size] += len(line.text)
    if not sizes:
        return {}
    body = sizes.most_common(1)[0][0]
    return {size: level for level, size in enumerate(sorted((s for s in sizes if s > 1.15 * body), reverse=True), 1)}


def parse_pdf(path: Path) -> ParsedDocument:
    try:
        document = pymupdf.open(path)
    except (RuntimeError, ValueError, OSError) as exc:
        raise IngestionError(f"the PDF cannot be opened ({type(exc).__name__})") from None
    with document:
        if document.needs_pass or not document.page_count:
            raise IngestionError("the PDF is protected or empty")
        hidden = sum(_erase_invisible_text(page) for page in document)
        pages = [_text_lines(page) for page in document]
        repeated = _repeated_lines(pages, document[0].rect.height)
        levels = _heading_levels(pages)
        blocks: list[Block] = []
        ocr_pages: list[int] = []
        for number, (page, lines) in enumerate(zip(document, pages), 1):
            page_blocks, used_ocr = _page_blocks(page, lines, number, repeated, levels)
            blocks += [block for block in page_blocks if block.text]
            if used_ocr:
                ocr_pages.append(number)
        return ParsedDocument(blocks=blocks, pages=len(pages), hidden_removed=hidden, ocr_pages=ocr_pages)
