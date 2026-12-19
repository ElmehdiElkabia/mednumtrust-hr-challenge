"""Compare the chunking strategies on labelled questions. Run: .venv/bin/python scripts/benchmark_chunking.py

Everything stays in memory: the database is not used or changed. A chunk counts as relevant when it
comes from the expected document and contains the expected evidence. The labels only grade the results,
the search never sees them.
"""
from __future__ import annotations

import json
import math
import sys
import time
from dataclasses import dataclass
from pathlib import Path

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

from config import get_settings  # noqa: E402
from ingestion.chunker import embedding_text, estimate_tokens, make_chunks  # noqa: E402
from ingestion.loader import load_document, read_manifest  # noqa: E402
from ingestion.models import Block, Chunk, SourceDocument  # noqa: E402
from ingestion.pipeline import EMBEDDING_BATCH, parse  # noqa: E402
from ingestion.sanitizer import sanitize  # noqa: E402
from tools.vector_tools import RESULT_LIMIT, embed_texts, question_text  # noqa: E402

QUESTIONS = SOLUTION_DIR / "benchmarks" / "retrieval_questions.json"


@dataclass(frozen=True)
class Candidate:
    source_id: str
    content: str
    vector: list[float]


def embed_all(texts: list[str]) -> list[list[float]]:
    """Unit vectors, so that a dot product is the cosine similarity used by pgvector."""
    vectors = []
    for start in range(0, len(texts), EMBEDDING_BATCH):
        for vector in embed_texts(texts[start:start + EMBEDDING_BATCH]):
            norm = math.sqrt(sum(x * x for x in vector))
            vectors.append([x / norm for x in vector])
    return vectors


def is_relevant(candidate: Candidate, label: dict) -> bool:
    content = " ".join(candidate.content.split())
    return candidate.source_id == label["source_id"] and any(
        all(text in content for text in group) for group in label["evidence"])


def evaluate(candidates: list[Candidate], labels: list[dict], question_vectors: list[list[float]]) -> dict:
    ranks, context = [], []
    for label, question in zip(labels, question_vectors):
        ranked = sorted(candidates, reverse=True,
                        key=lambda c: sum(a * b for a, b in zip(c.vector, question)))[:RESULT_LIMIT]
        ranks.append(next((i for i, c in enumerate(ranked, 1) if is_relevant(c, label)), None))
        context.append(sum(estimate_tokens(c.content) for c in ranked))
    found = [rank for rank in ranks if rank]
    return {"recall": len(found) / len(ranks), "mrr": sum(1 / rank for rank in found) / len(ranks),
            "first": ranks.count(1), "context": sum(context) / len(context),
            "missed": [label["question"] for label, rank in zip(labels, ranks) if not rank]}


def main() -> int:
    settings = get_settings()
    size, overlap = settings.chunk_max_tokens, settings.chunk_overlap_tokens
    documents: list[tuple[SourceDocument, list[Block]]] = []
    for entry in read_manifest():
        if entry["status"] == "published":
            document = load_document(entry)
            documents.append((document, sanitize(parse(document).blocks)[0]))
    labels = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    question_vectors = embed_all([question_text(label["question"]) for label in labels])
    print(f"{len(documents)} documents, {len(labels)} questions, top {RESULT_LIMIT}, model {settings.embedding_model}\n")

    # The small fixed size is a control: it shows whether a gain comes from structure or only from size.
    strategies = [("fixed", size, overlap), ("fixed", 120, 20), ("structured", size, overlap)]
    print(f"{'strategy':<24}{'chunks':>7}{'avg tokens':>12}{'Recall@5':>10}{'MRR@5':>8}{'rank 1':>8}"
          f"{'tokens sent':>13}{'embed s':>9}")
    results = {}
    for strategy, max_tokens, overlap_tokens in strategies:
        chunks: list[tuple[SourceDocument, Chunk]] = [
            (document, chunk) for document, blocks in documents
            for chunk in make_chunks(blocks, strategy, max_tokens, overlap_tokens)]
        start = time.perf_counter()
        vectors = embed_all([embedding_text(document.title, chunk) for document, chunk in chunks])
        seconds = time.perf_counter() - start
        candidates = [Candidate(document.source_id, chunk.content, vector)
                      for (document, chunk), vector in zip(chunks, vectors)]
        name = f"fixed {max_tokens}/{overlap_tokens}" if strategy == "fixed" else f"structured {max_tokens}"
        scores = results[name] = evaluate(candidates, labels, question_vectors)
        average = sum(estimate_tokens(chunk.content) for _, chunk in chunks) / len(chunks)
        print(f"{name:<24}{len(chunks):>7}{average:>12.0f}{scores['recall']:>10.3f}{scores['mrr']:>8.3f}"
              f"{scores['first']:>5}/{len(labels)}{scores['context']:>13.0f}{seconds:>9.1f}")
    print()
    for name, scores in results.items():
        print(f"{name}: not in the top {RESULT_LIMIT}: {scores['missed'] or 'none'}")
    best = max(results, key=lambda name: (results[name]["mrr"], results[name]["recall"], -results[name]["context"]))
    print(f"\nBest MRR: {best}. Configured strategy: {settings.chunk_strategy}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
