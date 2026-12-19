"""Two ways to cut a document into chunks. scripts/benchmark_chunking.py compares them."""
from __future__ import annotations

import math
import re
from typing import Iterator

from ingestion.models import Block, Chunk

# Measured on this corpus with the local embedding model: 3.3 characters per token.
# An estimate is enough here and avoids downloading a tokenizer.
CHARS_PER_TOKEN = 3.3


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def embedding_text(title: str, chunk: Chunk) -> str:
    """What is embedded: a short passage alone often does not say which policy it belongs to."""
    return "\n".join(part for part in (title, chunk.section, chunk.content) if part)


def _with_sections(blocks: list[Block]) -> Iterator[tuple[Block, str | None]]:
    """Pair each block with its heading path, for example "Carrière > Comment demander une formation ?"."""
    path: list[Block] = []
    for block in blocks:
        if block.kind == "heading":
            path = [h for h in path if h.level < block.level] + [block]
        # The document title is stored on the document. It is only used when there is nothing better.
        names = [h.text for h in path if h.level > 1] or [h.text for h in path]
        yield block, " > ".join(names) or None


def fixed_size_chunks(blocks: list[Block], max_tokens: int, overlap_tokens: int) -> list[Chunk]:
    """Baseline: a sliding window over the words, blind to headings and tables."""
    if not 0 <= overlap_tokens < max_tokens:
        raise ValueError("the overlap must be smaller than the chunk size")
    words = [(word, block.page, section)
             for block, section in _with_sections(blocks) for word in block.text.split()]
    chunks: list[Chunk] = []
    start = 0
    while start < len(words):
        end, size = start, 0.0
        while end < len(words) and size < max_tokens:
            size += (len(words[end][0]) + 1) / CHARS_PER_TOKEN
            end += 1
        _, page, section = words[start]
        chunks.append(Chunk(" ".join(w for w, _, _ in words[start:end]), page, section))
        if end == len(words):
            break
        back, size = end, 0.0
        while back > start + 1 and size < overlap_tokens:
            back -= 1
            size += (len(words[back][0]) + 1) / CHARS_PER_TOKEN
        start = back
    return chunks


def _split_long(block: Block, max_tokens: int) -> list[str]:
    """Split a block that is too long on its own: tables between rows, text between sentences."""
    if estimate_tokens(block.text) <= max_tokens:
        return [block.text]
    if block.kind == "table":
        pieces, joiner = block.text.split("\n"), "\n"
    else:
        pieces, joiner = re.split(r"(?<=[.!?;])\s+|\n", block.text), " "
    parts: list[str] = []
    for piece in pieces:
        if parts and estimate_tokens(parts[-1] + joiner + piece) <= max_tokens:
            parts[-1] += joiner + piece
        else:
            parts.append(piece)
    return parts


def structured_chunks(blocks: list[Block], max_tokens: int) -> list[Chunk]:
    """One chunk per section. A table or a rule is cut only when it is larger than a whole chunk."""
    chunks: list[Chunk] = []
    current: list[tuple[str, Block]] = []
    current_section: str | None = None

    def flush() -> None:
        if current:
            kinds = {block.kind for _, block in current}
            chunks.append(Chunk("\n".join(text for text, _ in current), current[0][1].page,
                                current_section, {"has_table": "table" in kinds}))
            current.clear()

    for block, section in _with_sections(blocks):
        if block.kind == "heading":
            flush()
            current_section = section
            continue
        for part in _split_long(block, max_tokens):
            if current and estimate_tokens("\n".join([t for t, _ in current] + [part])) > max_tokens:
                flush()
            current.append((part, block))
    flush()
    return chunks


def make_chunks(blocks: list[Block], strategy: str, max_tokens: int, overlap_tokens: int) -> list[Chunk]:
    if strategy == "fixed":
        return fixed_size_chunks(blocks, max_tokens, overlap_tokens)
    return structured_chunks(blocks, max_tokens)
