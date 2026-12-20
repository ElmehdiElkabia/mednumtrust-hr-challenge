"""Text-to-SQL on our own development questions (benchmarks/sql_questions.json), with the real model.

  bash scripts/test-env.sh run .venv-test/bin/python scripts/benchmark_sql.py [tune | held_out]

None of them is an official question. "tune" questions may guide a change of the rules or the prompt. "held_out"
ones only measure it: never look at them to write a rule. The reference rows come from the SQLite file, and the
comparison is the one of the official harness.
"""
from __future__ import annotations

import json
import sqlite3
import sys
import time
from collections import defaultdict
from pathlib import Path

SOLUTION_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = SOLUTION_DIR.parent
sys.path[:0] = [str(SOLUTION_DIR), str(REPO_DIR / "eval")]

from evaluate import results_match  # noqa: E402

from auth import UserContext  # noqa: E402
from database import close_pool  # noqa: E402
from nl2sql.pipeline import query_hr_data  # noqa: E402

HR = UserContext(employee_id=13, role="hr_admin")


def main() -> int:
    wanted = set(sys.argv[1:]) or {"tune", "held_out"}
    questions = json.loads((SOLUTION_DIR / "benchmarks" / "sql_questions.json").read_text(encoding="utf-8"))
    right: dict[str, list[bool]] = defaultdict(list)
    with sqlite3.connect(f"file:{REPO_DIR}/data/hris/mednumtrust_hr.db?mode=ro", uri=True) as db:
        for item in (q for q in questions if q["split"] in wanted):
            gold, start, sql = db.execute(item["gold_sql"]).fetchall(), time.perf_counter(), ""
            try:
                found = query_hr_data(HR, item["question"])
                sql, correct = found["sql"], results_match(gold, found["rows"]) == 1
            except Exception as exc:  # a question without a valid query is a wrong answer
                sql, correct = f"{type(exc).__name__}: {exc}", False
            right[item["split"]].append(correct)
            print(f"{'PASS' if correct else 'FAIL'} {time.perf_counter() - start:5.1f}s [{item['split']}] {item['question']}")
            if not correct:
                print(f"       {sql}")
    for split, marks in right.items():
        print(f"{split}: {sum(marks)}/{len(marks)} correct")
    close_pool()
    return 0


if __name__ == "__main__":
    sys.exit(main())
