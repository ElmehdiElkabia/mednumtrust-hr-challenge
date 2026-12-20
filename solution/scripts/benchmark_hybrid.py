"""Compare vector search and hybrid search on the labelled questions, in the real database.

  .venv/bin/python scripts/benchmark_hybrid.py
"""
from __future__ import annotations

import json
import statistics
import sys
import time
from pathlib import Path

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

from auth import UserContext  # noqa: E402
from benchmark_chunking import QUESTIONS, Candidate, is_relevant  # noqa: E402
from database import close_pool  # noqa: E402
from tools.vector_tools import RESULT_LIMIT, search_documents  # noqa: E402


def main() -> int:
    user = UserContext(employee_id=35, role="employee")
    labels = json.loads(QUESTIONS.read_text(encoding="utf-8"))
    ranks: dict[str, list[int | None]] = {}
    print(f"{len(labels)} questions, top {RESULT_LIMIT}\n{'mode':<10}{'Recall@5':>10}{'MRR@5':>8}{'rank 1':>9}{'median ms':>11}")
    for mode in ("vector", "hybrid"):
        ranks[mode], times = [], []
        for label in labels:
            start = time.perf_counter()
            results = search_documents(user, label["question"], mode=mode)["results"]
            times.append((time.perf_counter() - start) * 1000)
            ids = [r["chunk_id"] for r in results]
            assert len(ids) == len(set(ids)), "a passage appears twice"
            assert not any("archive" in r["source_id"].lower() or "_v2_" in r["source_id"] for r in results), "archived"
            ranks[mode].append(next((i for i, r in enumerate(results, 1)
                                     if is_relevant(Candidate(r["source_id"], r["content"], []), label)), None))
        found = [rank for rank in ranks[mode] if rank]
        print(f"{mode:<10}{len(found) / len(labels):>10.3f}{sum(1 / r for r in found) / len(labels):>8.3f}"
              f"{ranks[mode].count(1):>6}/{len(labels)}{statistics.median(times):>11.0f}")
    print("\nQuestions ranked differently (vector -> hybrid):")
    for label, before, after in zip(labels, ranks["vector"], ranks["hybrid"]):
        if before != after:
            print(f"  {before or '-'} -> {after or '-'}  {label['question']}")
    close_pool()
    return 0


if __name__ == "__main__":
    sys.exit(main())
