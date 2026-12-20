"""Extract the meaningful content of an intranet page."""
from __future__ import annotations

import re
from pathlib import Path

from bs4 import BeautifulSoup, Comment, Tag
from bs4.element import NavigableString
from soupsieve import SelectorSyntaxError

from ingestion.models import Block, IngestionError, ParsedDocument
from ingestion.tables import table_text

HEADINGS = {f"h{level}": level for level in range(1, 7)}
BOILERPLATE_TAGS = ["script", "style", "noscript", "template", "iframe", "object", "svg", "img",
                    "nav", "header", "footer", "aside", "form", "button"]
BOILERPLATE_NAMES = re.compile(r"cookie|consent|breadcrumb|pagemeta|suitebar|sidebar|navbar|\bmenu\b", re.I)
HIDDEN_STYLE = re.compile(
    r"display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(\.0+)?\s*(;|$)|font-size\s*:\s*0"
    r"|(left|top|text-indent)\s*:\s*-\d{3,}", re.I)  # the last line: text pushed off the screen
CSS_RULE = re.compile(r"([^{}]+)\{([^{}]*)\}")


def _hidden_by_css(soup: BeautifulSoup) -> list[Tag]:
    """Elements that the page's own style sheet hides."""
    css = re.sub(r"/\*.*?\*/", "", " ".join(style.get_text() for style in soup.find_all("style")), flags=re.S)
    hidden: list[Tag] = []
    for selectors, body in CSS_RULE.findall(css):
        for selector in selectors.split(",") if HIDDEN_STYLE.search(body) else ():
            try:
                hidden += soup.select(selector.strip())
            except (SelectorSyntaxError, NotImplementedError):
                continue  # browser-only syntax such as ::before, which holds no page text
    return hidden


def _is_hidden(tag: Tag) -> bool:
    return (tag.has_attr("hidden") or tag.get("aria-hidden") == "true"
            or bool(HIDDEN_STYLE.search(tag.get("style") or "")))


def _remove_hidden(soup: BeautifulSoup) -> int:
    hidden = [node for node in soup.find_all(string=lambda s: isinstance(s, Comment))]
    hidden += _hidden_by_css(soup)
    hidden += [tag for tag in soup.find_all(True) if _is_hidden(tag)]
    removed = 0
    for node in hidden:
        # A node can be listed twice, or sit inside one that is already gone.
        if node.parent is None or getattr(node, "decomposed", False):
            continue
        if isinstance(node, Tag):
            removed += bool(node.get_text(strip=True))
            node.decompose()
        else:
            removed += bool(node.strip())
            node.extract()
    return removed


def _remove_boilerplate(soup: BeautifulSoup) -> None:
    for tag in soup.find_all(BOILERPLATE_TAGS):
        tag.decompose()
    for tag in soup.find_all(True):
        if tag.decomposed or tag.name in ("html", "body", "main"):
            continue
        names = " ".join([tag.get("id") or "", *(tag.get("class") or [])])
        if BOILERPLATE_NAMES.search(names):
            tag.decompose()


def _text(node: Tag) -> str:
    return re.sub(r"\s+", " ", node.get_text()).strip()


def _table(tag: Tag) -> str:
    rows = [[_text(cell) for cell in row.find_all(["th", "td"])] for row in tag.find_all("tr")]
    return table_text(rows)


def _walk(node: Tag, blocks: list[Block]) -> None:
    """Collect blocks in reading order. Loose text inside a container becomes a paragraph."""
    loose: list[str] = []

    def flush() -> None:
        text = re.sub(r"\s+", " ", "".join(loose)).strip()
        if text:
            blocks.append(Block("paragraph", text))
        loose.clear()

    for child in node.children:
        if isinstance(child, NavigableString):
            loose.append(str(child))
            continue
        if child.name in HEADINGS:
            flush()
            blocks.append(Block("heading", _text(child), level=HEADINGS[child.name]))
        elif child.name == "table":
            flush()
            blocks.append(Block("table", _table(child)))
        elif child.name in ("ul", "ol"):
            flush()
            items = [f"- {_text(item)}" for item in child.find_all("li", recursive=False)]
            blocks.append(Block("paragraph", "\n".join(items)))
        elif child.name == "p" or child.find(list(HEADINGS) + ["p", "table", "ul", "ol", "div"]):
            flush()
            _walk(child, blocks)
        elif child.name in ("div", "section", "article", "blockquote", "pre", "dl"):
            flush()
            blocks.append(Block("paragraph", _text(child)))
        else:
            loose.append(child.get_text())
    flush()


def parse_html(path: Path) -> ParsedDocument:
    try:
        soup = BeautifulSoup(path.read_bytes(), "html.parser")
    except OSError as exc:
        raise IngestionError(f"the page cannot be read ({type(exc).__name__})") from None
    hidden = _remove_hidden(soup)
    _remove_boilerplate(soup)
    root = soup.find("main") or soup.body or soup
    blocks: list[Block] = []
    _walk(root, blocks)
    blocks = [b for b in blocks if b.text]
    if not blocks:
        raise IngestionError("the page has no readable content")
    return ParsedDocument(blocks=blocks, pages=1, hidden_removed=hidden)
