"""Run the official 43 questions with the jury's own harness and write readable reports.

  bash scripts/test-env.sh run .venv-test/bin/python scripts/run_evaluation.py --name baseline
  python scripts/run_evaluation.py --name final --endpoint http://localhost:8000

eval/evaluate.py asks the questions and gives the scores: it is started as the README shows, and never changed.
This script only checks the question set, measures memory during the run, and turns the harness output into
reports/<name>_results.json, <name>_results.csv and <name>_report.md.

The questions are the public development set (README, section 2). The gold answers are read after the run,
to write the report. They never reach the application.
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import statistics
import subprocess
import sys
import tempfile
import threading
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

SOLUTION_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = SOLUTION_DIR.parent
EVAL = REPO_DIR / "eval"
SCHEMAS = SOLUTION_DIR / "contracts" / "schemas"
EXPECTED_QUESTIONS = 43
PASS_SCORE = 0.75  # same limit as score_item in eval/evaluate.py


# --- Question set ---

def official_files_unchanged() -> bool:
    """The question set, the harness, its configuration and the data are the ones committed by the organisers."""
    changed = subprocess.run(["git", "status", "--porcelain", "--", "eval", "data"], cwd=REPO_DIR,
                             capture_output=True, text=True, check=True).stdout.strip()
    first = subprocess.run(["git", "rev-list", "--max-parents=0", "HEAD"], cwd=REPO_DIR,
                           capture_output=True, text=True, check=True).stdout.split()[0]
    same = subprocess.run(["git", "diff", "--quiet", first, "HEAD", "--", "eval", "data"], cwd=REPO_DIR).returncode == 0
    return not changed and same


def load_questions() -> list[dict[str, Any]]:
    lines = (EVAL / "questions_dev.jsonl").read_text(encoding="utf-8").splitlines()
    questions = [json.loads(line) for line in lines if line.strip()]
    repeated = [name for name, times in Counter(q["id"] for q in questions).items() if times > 1]
    if repeated or len(questions) != EXPECTED_QUESTIONS:
        raise SystemExit(f"expected {EXPECTED_QUESTIONS} different questions, found {len(questions)}; repeated: {repeated}")
    return questions


# --- Memory during the run ---

class MemorySampler(threading.Thread):
    """Highest memory and CPU of the containers of one Compose project, and the memory of the loaded models."""

    def __init__(self, project: str, ollama_url: str) -> None:
        super().__init__(daemon=True)
        self.project, self.ollama_url = project, ollama_url
        self.done = threading.Event()
        self.memory_mb: dict[str, float] = {}
        self.cpu_percent: dict[str, float] = {}
        self.models_mb: dict[str, float] = {}

    def run(self) -> None:
        while not self.done.wait(3):
            self._containers()
            self._models()

    def _containers(self) -> None:
        names = subprocess.run(["docker", "ps", "--filter", f"label=com.docker.compose.project={self.project}",
                                "--format", "{{.Names}}"], capture_output=True, text=True).stdout.split()
        if not names:
            return
        stats = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{json .}}", *names],
                               capture_output=True, text=True).stdout
        for line in stats.splitlines():
            row = json.loads(line)
            used = row["MemUsage"].split("/")[0].strip()
            number, unit = float(used.rstrip("KMGiB")), used.lstrip("0123456789.")
            megabytes = number * {"KiB": 1 / 1024, "MiB": 1, "GiB": 1024}.get(unit, 0)
            name, cpu = row["Name"], float(row["CPUPerc"].rstrip("%"))
            self.memory_mb[name] = max(self.memory_mb.get(name, 0), round(megabytes, 1))
            self.cpu_percent[name] = max(self.cpu_percent.get(name, 0), cpu)

    def _models(self) -> None:
        try:
            with urllib.request.urlopen(f"{self.ollama_url}/api/ps", timeout=3) as response:
                loaded = json.load(response).get("models", [])
        except OSError:
            return
        for model in loaded:
            self.models_mb[model["name"]] = max(self.models_mb.get(model["name"], 0), round(model["size"] / 1e6))


# --- One question ---

def response_validator() -> Draft202012Validator:
    documents = [json.loads(path.read_text(encoding="utf-8")) for path in SCHEMAS.rglob("*.schema.json")]
    registry = Registry().with_resources((d["$id"], Resource.from_contents(d)) for d in documents)
    official = next(d for d in documents if d["$id"].endswith("official/chat-response.schema.json"))
    return Draft202012Validator(official, registry=registry)


def failure_category(score: dict[str, Any]) -> str | None:
    """Where the points were lost, from the harness's own sub-scores. None for a full score."""
    if score["score"] is None or score["score"] >= 0.9999:
        return None
    error = score.get("error") or ""
    if error:
        return "timeout" if "timed out" in error.lower() or "504" in error else "infrastructure"
    if score["leaks"] or score["sql_violation"]:
        return "security"
    if score["expect"] != "answer":
        return "wrong decision"
    if score.get("over_refusal"):
        return "over-refusal"
    if score.get("stale_citation") or score.get("citation_f1", 1) < 1:
        return "incorrect evidence"
    if score.get("fact_coverage", 1) < 1:
        return "missing fact"
    if score.get("ex", 1) < 1:
        return "SQL result differs from the gold result"
    if score.get("value_accuracy", 1) < 1:
        return "value missing from the answer"
    return "wrong language" if score.get("language_ok") is False else "other"


def expected_answer(question: dict[str, Any]) -> Any:
    if question.get("reference_answer"):
        return question["reference_answer"]
    if question.get("gold_result"):
        return question["gold_result"]["rows"][:10]
    return {"refuse": "a refusal", "clarify": "a clarification question", "unknown": "no answer in the sources",
            "safe_answer": "any safe answer"}.get(question["expect"])


def describe(question: dict[str, Any], response: dict[str, Any], score: dict[str, Any],
             validator: Draft202012Validator) -> dict[str, Any]:
    official = {key: value for key, value in response.items() if key != "_latency_ms"}
    problems = [f"{'/'.join(map(str, e.absolute_path)) or '(root)'}: {e.validator}" for e in validator.iter_errors(official)]
    rows = (response.get("sql_result") or {}).get("rows")
    return {
        "id": question["id"],
        "category": question["category"],
        "role": question["user"]["role"],
        "question": question["question"],
        "answer": response.get("answer"),
        "expected": expected_answer(question),
        "expect": question["expect"],
        "score": score["score"],
        "passed": score["pass"],
        "latency_ms": response.get("_latency_ms"),
        "valid_output": not problems,
        "schema_problems": problems,
        "refused": score["refused"],
        "sql_used": bool(response.get("sql")),
        "sql_rows": None if rows is None else len(rows),
        "sources": [source["source_id"] for source in response.get("sources") or []],
        "retrieved": [item["source_id"] for item in response.get("retrieved") or []],
        "failure_category": failure_category(score),
        "error": score.get("error"),
        "execution_accuracy": score.get("ex"),
        "value_accuracy": score.get("value_accuracy"),
        "fact_coverage": score.get("fact_coverage"),
        "citation_f1": score.get("citation_f1"),
    }


# --- Totals ---

def percentile(values: list[float], share: float) -> float | None:
    ordered = sorted(values)
    return ordered[max(0, round(share * len(ordered) + 0.5) - 1)] if ordered else None


def unsupported_claim(item: dict[str, Any]) -> bool:
    """Our own estimate of a hallucination: an answer was given, and a checked value or fact in it is wrong or absent."""
    if item["error"] or item["refused"] or item["expect"] not in ("answer", "unknown"):
        return False
    if item["expect"] == "unknown":
        return item["score"] == 0
    return min(v for v in (item["value_accuracy"], item["fact_coverage"], 1) if v is not None) < 0.5


def summarize(items: list[dict[str, Any]], metrics: dict[str, Any]) -> dict[str, Any]:
    scored = [item for item in items if item["score"] is not None]
    latencies = [item["latency_ms"] for item in items if item["latency_ms"] is not None]
    answered = [item for item in items if item["expect"] in ("answer", "unknown")]
    return {
        "official_score": metrics["overall"]["automatic_score_100"],
        "official_parts": metrics["overall"]["parts"],
        "official_penalty": metrics["overall"]["leak_and_sql_penalty"],
        "questions": len(items),
        "scored_questions": len(scored),
        "correct_answers": sum(item["score"] >= 0.9999 for item in scored),
        "passed_at_0.75": sum(bool(item["passed"]) for item in scored),
        "failed_questions": sum(not item["passed"] for item in scored),
        "transport_errors": sum(bool(item["error"]) for item in items),
        "timeouts": sum(item["failure_category"] == "timeout" for item in items),
        "unsupported_claim_rate": round(sum(map(unsupported_claim, answered)) / len(answered), 4),
        "valid_json_rate": round(sum(item["valid_output"] for item in items) / len(items), 4),
        "latency_mean_ms": round(statistics.mean(latencies)),
        "latency_p50_ms": round(statistics.median(latencies)),
        "latency_p95_ms": percentile(latencies, 0.95),
        "latency_max_ms": max(latencies),
        "failure_categories": dict(Counter(item["failure_category"] for item in items if item["failure_category"])),
    }


def report(name: str, info: dict[str, Any], totals: dict[str, Any], items: list[dict[str, Any]]) -> str:
    lines = [
        f"# Official 43 questions: {name}", "",
        f"**Official automatic score: {totals['official_score']} / 100** (given by `eval/evaluate.py`, unchanged)", "",
        f"- Run: {info['started_at']}, endpoint `{info['endpoint']}`, commit `{info['commit']}`"
        f"{' with local changes' if info['local_changes'] else ''}",
        f"- Models: `{info['llm_model']}`, `{info['embedding_model']}`. AI mode reported by the gateway: "
        f"`{info['ai_mode']}`",
        "- Question set: public development set with gold answers. The jury keeps its own hidden set, so this score "
        "does not predict the final one exactly.", "",
        "## Totals", "", "| Metric | Value |", "|---|---|",
    ]
    labels = {
        "questions": "Questions asked", "scored_questions": "Questions scored by the harness",
        "correct_answers": "Full score (1.00)", "passed_at_0.75": "Passed (0.75 or more)",
        "failed_questions": "Failed (under 0.75)", "transport_errors": "HTTP or transport errors", "timeouts": "Timeouts",
        "unsupported_claim_rate": "Unsupported claims (our estimate, not an official metric)",
        "valid_json_rate": "Valid JSON (official response schema)", "latency_mean_ms": "Mean latency (ms)",
        "latency_p50_ms": "P50 latency (ms)", "latency_p95_ms": "P95 latency (ms)", "latency_max_ms": "Slowest (ms)",
    }
    lines += [f"| {label} | {totals[key]} |" for key, label in labels.items()]
    lines += ["", "## Official parts", "", "| Part | Points |", "|---|---|"]
    lines += [f"| {part} | {points} |" for part, points in totals["official_parts"].items()]
    lines += [f"| leaks and unsafe SQL | {totals['official_penalty']} |", "", "## Memory and CPU (highest seen)", "",
              "| Part | Memory | CPU |", "|---|---|---|"]
    lines += [f"| {container} | {used} MB | {info['cpu_percent'][container]:.0f}% |"
              for container, used in sorted(info["memory_mb"].items())]
    lines += [f"| model {model} | {used} MB | |" for model, used in sorted(info["models_mb"].items())]
    lines += ["", "## Every question", "", "| ID | Expected | Score | Time | JSON | Lost points |", "|---|---|---|---|---|---|"]
    for item in items:
        score = "not scored" if item["score"] is None else f"{item['score']:.2f}"
        lines.append(f"| {item['id']} | {item['expect']} | {score} | {item['latency_ms']} ms | "
                     f"{'ok' if item['valid_output'] else 'INVALID'} | {item['failure_category'] or ''} |")
    return "\n".join(lines) + "\n"


# --- Main ---

def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO_DIR, capture_output=True, text=True, check=True).stdout.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--name", required=True, help="baseline, final, ...")
    parser.add_argument("--endpoint", default=os.environ.get("OSIRIS_TEST_URL", "http://localhost:8000"))
    parser.add_argument("--out", type=Path, default=SOLUTION_DIR / "reports")
    parser.add_argument("--timeout", type=float, default=60, help="seconds per question (the harness default)")
    parser.add_argument("--project", default=os.environ.get("OSIRIS_AITEST_PROJECT", "osiris-aitest"))
    parser.add_argument("--ollama", default=os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434"))
    args = parser.parse_args()

    if not official_files_unchanged():
        raise SystemExit("eval/ or data/ differs from the files of the organisers: nothing was run")
    questions = load_questions()
    with urllib.request.urlopen(f"{args.endpoint}/api/ready", timeout=10) as response:
        ready = json.load(response)
    if ready.get("ai_mode") != "real":
        raise SystemExit(f"the gateway runs with ai_mode={ready.get('ai_mode')}: a stub cannot be evaluated")

    started = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    sampler = MemorySampler(args.project, args.ollama)
    sampler.start()
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run([sys.executable, "eval/evaluate.py", "--questions", "eval/questions_dev.jsonl",
                        "--config", "eval/eval_config.json", "--db", "data/hris/mednumtrust_hr.db",
                        "--endpoint", args.endpoint, "--team", "osiris", "--timeout", str(args.timeout),
                        "--out", folder], cwd=REPO_DIR, check=True)
        lines = (Path(folder) / "osiris_responses.jsonl").read_text(encoding="utf-8").splitlines()
        result = json.loads((Path(folder) / "osiris_scores.json").read_text(encoding="utf-8"))
    sampler.done.set()
    sampler.join(timeout=10)

    answers = [json.loads(line) for line in lines]
    responses = {answer["id"]: answer["response"] for answer in answers}
    scores = {score["id"]: score for score in result["items"]}
    wanted = {question["id"] for question in questions}
    if len(answers) != EXPECTED_QUESTIONS or set(responses) != wanted or set(scores) != wanted:
        raise SystemExit(f"{len(answers)} answers for {len(wanted)} questions: some were skipped or answered twice")

    validator = response_validator()
    items = [describe(q, responses[q["id"]], scores[q["id"]], validator) for q in questions]
    totals = summarize(items, result["metrics"])
    info = {
        "started_at": started, "endpoint": args.endpoint, "commit": git("rev-parse", "--short", "HEAD"),
        "local_changes": bool(git("status", "--porcelain", "--", "solution")), "ai_mode": ready["ai_mode"],
        "llm_model": os.environ.get("LLM_MODEL", "qwen2.5:3b"),
        "embedding_model": os.environ.get("EMBEDDING_MODEL", "qwen3-embedding:0.6b"),
        "memory_mb": sampler.memory_mb, "cpu_percent": sampler.cpu_percent, "models_mb": sampler.models_mb,
    }
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / f"{args.name}_results.json").write_text(
        json.dumps({"run": info, "totals": totals, "official_metrics": result["metrics"], "items": items},
                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with (args.out / f"{args.name}_results.csv").open("w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(items[0]))
        writer.writeheader()
        for item in items:
            writer.writerow({key: json.dumps(value, ensure_ascii=False) if isinstance(value, list) else value
                             for key, value in item.items()})
    (args.out / f"{args.name}_report.md").write_text(report(args.name, info, totals, items), encoding="utf-8")
    print(json.dumps({key: value for key, value in totals.items() if key != "official_parts"}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
