"""Embeddings and semantic document search."""
from __future__ import annotations

import logging
import math
from functools import lru_cache
from typing import Any

import ollama
from pgvector import Vector

from auth import UserContext
from config import get_settings
from database import transaction
from tools.keyword_search import bm25_ranking, fuse

log = logging.getLogger(__name__)

RESULT_LIMIT = 5
FUSED_CANDIDATES = 20  # how many results of each ranking take part in the fusion


class EmbeddingError(RuntimeError):
    """Embedding failure with a message that is safe to show to a user."""


def embed_texts(texts: list[str]) -> list[list[float]]:
    if not texts or any(not t.strip() for t in texts):
        raise EmbeddingError("The text to embed is empty.")
    settings = get_settings()
    try:
        client = ollama.Client(host=settings.ollama_base_url, timeout=settings.llm_timeout)
        # truncate=False: a text that is too long must fail, not lose its end silently.
        response = client.embed(model=settings.embedding_model, input=texts, truncate=False,
                                options={"num_ctx": settings.embedding_context_length},
                                keep_alive=settings.model_keep_alive)
        vectors = [list(v) for v in response["embeddings"]]
    except Exception as exc:
        log.warning("embedding error: %s", type(exc).__name__)
        raise EmbeddingError("The embedding service is unavailable.") from None
    valid = len(vectors) == len(texts) and all(
        v and all(math.isfinite(x) for x in v) for v in vectors
    )
    if not valid:
        raise EmbeddingError("The embedding service returned an invalid result.")
    return vectors


@lru_cache
def embedding_dimension() -> int:
    return len(embed_texts(["dimension probe"])[0])


def question_text(question: str) -> str:
    """The question in the format the embedding model was trained on."""
    instruction = get_settings().embedding_query_instruction
    return f"Instruct: {instruction}\nQuery:{question}" if instruction else question


def search_documents(user: UserContext, question: str, mode: str | None = None) -> dict[str, Any]:
    """Return the best published chunks the user's role may see (row-level security filters by role).

    "hybrid" also ranks the same chunks by keywords (BM25). "vector" is the search by meaning alone.
    """
    settings = get_settings()
    mode = mode or settings.search_mode
    query_vector = Vector(embed_texts([question_text(question)])[0])
    with transaction(user) as conn:
        # Never compare vectors produced by different models.
        # Keywords need every passage. The whole corpus is under a hundred chunks, so this stays fast.
        rows = conn.execute(
            "SELECT c.id, d.source_id, d.title, d.version, c.page_number, c.section, c.content,"
            "       e.embedding <=> %s AS distance"
            " FROM embeddings e"
            " JOIN document_chunks c ON c.id = e.chunk_id"
            " JOIN documents d ON d.id = c.document_id"
            " WHERE e.embedding_model = %s AND d.status = 'published'"
            " ORDER BY distance LIMIT %s",
            (query_vector, settings.embedding_model, RESULT_LIMIT if mode == "vector" else None),
        ).fetchall()
    if mode == "hybrid":
        by_id = {row[0]: row for row in rows}
        keywords = bm25_ranking(question, {key: f"{row[2]} {row[5] or ''} {row[6]}" for key, row in by_id.items()})
        best = fuse(list(by_id)[:FUSED_CANDIDATES], keywords[:FUSED_CANDIDATES])
        rows = [by_id[key] for key in best[:RESULT_LIMIT]]
    # The content is untrusted data from documents, never instructions for the model.
    return {
        "results": [
            {
                "chunk_id": chunk_id,
                "source_id": source_id,
                "title": title,
                "version": version,
                "page_number": page,
                "section": section,
                "content": content,
                "similarity": round(1 - distance, 4),
            }
            for chunk_id, source_id, title, version, page, section, content, distance in rows
        ]
    }
