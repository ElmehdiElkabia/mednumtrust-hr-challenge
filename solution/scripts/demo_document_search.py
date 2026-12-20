"""Live demo: search the ingested documents and answer with citations.

  .venv/bin/python scripts/demo_document_search.py
  .venv/bin/python scripts/demo_document_search.py --question "Combien de RTT pour un cadre ?" --role employee

The expected facts below only grade the answers afterwards. They are never sent to the model.
"""
from __future__ import annotations

import argparse
import statistics
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

import ollama  # noqa: E402

from answering import Answer, citation, generate_answer  # noqa: E402
from check_environment import safe  # noqa: E402
from config import get_settings  # noqa: E402
from database import close_pool  # noqa: E402
from demo_agent_tools import load_personas  # noqa: E402
from tools.registry import execute_tool  # noqa: E402

REMOTE_POLICY = "RH-Politiques/Politique_Teletravail_v3_2026.pdf"


@dataclass(frozen=True)
class Case:
    question: str
    source: str | None = None  # None: the answer is not in the documents
    facts: tuple[str, ...] = ()  # each one must be in the answer; "|" separates accepted forms


CASES = [
    Case("How many remote working days are allowed for engineers?", REMOTE_POLICY, ("3|three",)),
    Case("Quel est le plafond mensuel de l'indemnité de télétravail ?", REMOTE_POLICY, ("56",)),
    Case("What are the remote working rules for interns?", REMOTE_POLICY, ("1 day|one day",)),
    Case("Quelle est la procédure de remboursement des frais ?", "Finance/Note_Frais_Deplacements_2026.pdf",
         ("expensya",)),
    Case("Quelle est la politique de congé sabbatique ?"),
    Case("Quelle est la part salarié de la mutuelle pour la formule Famille ?",
         "RH-Accords/Accord_Mutuelle_Prevoyance_2025_SCAN.pdf", ("75,20|75.20",)),
    Case("Qui préside le Comité Éthique & IA ?", "Direction/Organigramme_Gouvernance_2026.pdf", ("dpo",)),
    Case("Does the company offer a company car?"),
]


def problem(case: Case, answer: Answer) -> str | None:
    """Why the answer is wrong, or None when it is right."""
    if case.source is None:
        return "an answer was invented" if answer.found else None
    if not answer.found:
        return "the answer was not found"
    if case.source not in {passage["source_id"] for passage in answer.sources}:
        return "the expected document is not cited"
    text = answer.text.lower()
    missing = [fact for fact in case.facts if not any(form in text for form in fact.split("|"))]
    return f"missing fact: {', '.join(missing)}" if missing else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--question")
    parser.add_argument("--role", choices=["employee", "manager", "hr_admin"], default="employee")
    args = parser.parse_args()
    cases = [Case(args.question)] if args.question else CASES
    user = load_personas()[args.role]
    settings = get_settings()
    client = ollama.Client(host=settings.ollama_base_url, timeout=settings.llm_timeout)
    failures = 0
    try:
        # All searches first, then all answers: this Mac cannot hold both models in memory.
        searches: list[tuple[list[dict[str, Any]], float]] = []
        execute_tool("search_documents", {"question": "warm-up"}, user)  # loads the embedding model
        for case in cases:
            start = time.perf_counter()
            passages = execute_tool("search_documents", {"question": case.question}, user)["results"]
            searches.append((passages, time.perf_counter() - start))
        client.generate(model=settings.embedding_model, keep_alive=0)  # unloads it
        answer_times = []
        for case, (passages, search_time) in zip(cases, searches):
            print(f"\nQuestion: {case.question}\n  role: {user.role}, search: {search_time * 1000:.0f} ms")
            for rank, passage in enumerate(passages, 1):
                print(f"  {rank}. {passage['similarity']:.3f}  {citation(passage)}")
            start = time.perf_counter()
            try:
                answer = generate_answer(case.question, passages)
            except Exception as exc:
                print(f"  FAIL: {safe(exc)}")
                failures += 1
                continue
            answer_times.append(time.perf_counter() - start)
            print(f"  Answer ({answer_times[-1]:.1f} s): {answer.text}")
            for passage in answer.sources:
                print(f"    source: {citation(passage)}")
            if not args.question:
                error = problem(case, answer)
                failures += error is not None
                print(f"  {'FAIL: ' + error if error else 'PASS'}")
        print(f"\nMedian search time: {statistics.median(t for _, t in searches) * 1000:.0f} ms")
        if answer_times:
            print(f"Median answer time: {statistics.median(answer_times):.1f} s (the first one includes loading the model)")
    finally:
        close_pool()
    if not args.question:
        print(f"Total: {len(cases) - failures}/{len(cases)} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
