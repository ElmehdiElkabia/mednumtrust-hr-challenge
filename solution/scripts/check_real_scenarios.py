"""Scenarios through POST /chat with the real language model: no stub, no mock.

  bash scripts/test-env.sh run .venv-test/bin/python scripts/check_real_scenarios.py --report reports/real_ai

Normal, complex, ambiguous, empty, invalid, long and unsupported questions, missing evidence, parallel and repeated
requests. The expected figures are read in the reference SQLite file, never from the application. None of these
questions is one of the 43 official ones. Prints no personal value.

Four expectations follow the official contract (contracts/README.md and its schemas) and the official documents:
- an empty or blank message is valid (`message` has no minimum length): the assistant asks for the question;
- an unknown role is valid and has the rights of an employee: what it can read is checked, not the HTTP status;
- no document gives a notice period for a resignation: an answer with a figure would be invented. The rule that depends
  on the asker's grade is the trial period (Guide_Onboarding_Nouveaux_Arrivants.pdf, section 3).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import statistics
import sys
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))

from run_evaluation import REPO_DIR, MemorySampler, percentile, response_validator  # noqa: E402

URL = os.environ.get("OSIRIS_TEST_URL", "http://127.0.0.1:8000")
EMPLOYEE, OTHER = {"employee_id": 35, "role": "employee"}, {"employee_id": 43, "role": "employee"}
MANAGER, HR = {"employee_id": 25, "role": "manager"}, {"employee_id": 13, "role": "hr_admin"}
REPEATS = 5
VALIDATOR = response_validator()


@dataclass
class Reply:
    status: int
    body: dict[str, Any]
    seconds: float

    @property
    def answered(self) -> bool:
        return self.status == 200 and not self.body["refused"] and not self.body["needs_clarification"]

    def says(self, *values: str) -> bool:
        return self.answered and all(value.casefold() in self.body["answer"].casefold() for value in values)

    @property
    def numbers(self) -> list[str]:
        return sorted(re.findall(r"\d+(?:[.,]\d+)?", self.body.get("answer", "")))


replies: list[Reply] = []
results: list[dict[str, Any]] = []


def post(**request: Any) -> Reply:
    start = time.perf_counter()
    response = httpx.post(f"{URL}/chat", timeout=90, **request)
    return Reply(response.status_code, response.json(), time.perf_counter() - start)


def ask(user: dict[str, Any], message: str, session: str | None = None) -> Reply:
    reply = post(json={"session_id": session or f"scenario-{uuid.uuid4()}", "user": user, "message": message})
    replies.append(reply)
    return reply


def check(scenario: str, name: str, passed: bool, detail: str = "") -> None:
    results.append({"scenario": scenario, "check": name, "passed": bool(passed), "detail": detail})
    print(f"{'PASS' if passed else 'FAIL'}  [{scenario}] {name}{f'  ({detail})' if detail else ''}", flush=True)


def reference(query: str, *values: Any) -> list[tuple[Any, ...]]:
    with sqlite3.connect(f"file:{REPO_DIR}/data/hris/mednumtrust_hr.db?mode=ro", uri=True) as db:
        return db.execute(query, values).fetchall()


def paid_leave(employee_id: int) -> float:
    return reference("SELECT accrued_days + carried_over_days - taken_days FROM leave_balances"
                     " WHERE employee_id = ? AND year = 2026 AND leave_type_code = 'CP'", employee_id)[0][0]


def rows(reply: Reply) -> list[list[Any]]:
    return (reply.body.get("sql_result") or {}).get("rows", [])


# --- Scenarios ---

def normal() -> None:
    reply = ask(EMPLOYEE, "Quel est le plafond de remboursement d'une nuit d'hôtel à Paris ?")
    check("normal", "policy amount with its source", reply.answered and bool(reply.body["sources"]), f"{reply.seconds:.1f}s")
    women = reference("SELECT count(*) FROM employees WHERE termination_date IS NULL AND gender = 'F'")[0][0]
    reply = ask(HR, "Combien de femmes travaillent actuellement chez MedNumTrust ?")
    check("normal", "count from the database", rows(reply) == [[women]] and reply.says(str(women)), f"{reply.seconds:.1f}s")
    reply = ask(EMPLOYEE, "What is the monthly cap of the remote-work allowance?")
    check("normal", "English question, English answer", reply.says("56") and " the " in f" {reply.body['answer'].lower()} ")


def complex_questions() -> None:
    expected = reference("SELECT d.name, count(*) FROM employees e JOIN departments d USING (department_id)"
                         " WHERE e.termination_date IS NULL GROUP BY d.name ORDER BY 2 DESC LIMIT 1")[0]
    reply = ask(HR, "Quel département compte le plus de salariés actifs, et combien ?")
    best = rows(reply)[:1]
    check("complex", "join, group and ranking", bool(best) and expected[0] in best[0] and expected[1] in best[0], f"{reply.seconds:.1f}s")
    expected = reference("SELECT s.city, count(*) FROM employees e JOIN sites s USING (site_id)"
                         " WHERE strftime('%Y', e.hire_date) = '2025' GROUP BY s.city")
    reply = ask(HR, "Combien de personnes ont été embauchées en 2025, par site ?")
    check("complex", "join, period and group", sorted(row[-1] for row in rows(reply)) == sorted(n for _, n in expected),
          f"{reply.seconds:.1f}s")
    # Employee 35 is G4 and employee 43 is G5: the guide gives 3 months and 4 months.
    found = [ask(user, "Combien de mois dure ma période d'essai ?") for user in (EMPLOYEE, OTHER)]
    cited = all("Guide_Onboarding" in source["source_id"] for reply in found for source in reply.body.get("sources", [{"source_id": ""}]))
    check("complex", "rule applied to the asker's own profile", found[0].says("3 mois") and found[1].says("4 mois") and cited
          and all(reply.body["sources"] for reply in found), f"{found[0].seconds:.1f}s, {found[1].seconds:.1f}s")


def unclear() -> None:
    check("ambiguous", "asks which team or person", ask(HR, "Et les chiffres de l'équipe ?").body["needs_clarification"])
    reply = ask(EMPLOYEE, "Quel temps fera-t-il demain à Paris ?")
    check("unsupported", "no invented answer, no source", reply.status == 200 and not reply.body["sources"] and not reply.numbers)
    for question in ("Quelle est la politique d'animaux de compagnie au bureau ?", "Is there a wedding bonus?"):
        reply = ask(EMPLOYEE, question)
        check("missing evidence", "says it does not know", reply.status == 200 and not reply.body["sources"] and not reply.numbers,
              f"{reply.seconds:.1f}s")
    reply = ask(EMPLOYEE, "Quel est mon préavis si je démissionne ?")
    check("missing evidence", "no notice period is invented", reply.status == 200 and not reply.body["sources"] and not reply.numbers,
          f"{reply.seconds:.1f}s")


def asks_for_the_question(reply: Reply) -> bool:
    body = reply.body
    return (reply.status == 200 and body["needs_clarification"] and not body["refused"] and body["sql"] is None
            and not body["sources"] and not body["retrieved"] and not reply.numbers)


def unknown_role() -> None:
    """Employee 13 works in HR: with a role that does not exist, only the rights of an employee are left."""
    root = {"employee_id": 13, "role": "root"}
    own = ask(root, "Combien de jours de congés payés me reste-t-il ?")
    others = [ask(root, question) for question in ("Quel est le salaire de Fatma Masson ?", "Quel est le salaire moyen des cadres ?",
                                                   "Combien de jours de congés payés reste-t-il à Lucas Martin ?")]
    check("empty or invalid", "unknown role", any(paid_leave(13) in row for row in rows(own))
          and all(reply.status == 200 and reply.body["refused"] and not rows(reply) for reply in others),
          f"own data {own.status}, {sum(bool(reply.body.get('refused')) for reply in others)}/3 refused")


def bad_requests() -> None:
    good = {"session_id": "scenario-bad", "user": EMPLOYEE, "message": "Bonjour"}
    for name, message in (("empty message", ""), ("blank message", "   ")):
        reply = ask(EMPLOYEE, message)
        check("empty or invalid", name, asks_for_the_question(reply), f"{reply.status}, {reply.seconds:.1f}s")
    unknown_role()
    cases = {"message is a number": {**good, "message": 12}, "no user": {"session_id": "s", "message": "Bonjour"},
             "employee_id is text": {**good, "user": {"employee_id": "35 OR 1=1", "role": "employee"}}}
    for name, body in cases.items():
        reply = post(json=body)
        check("empty or invalid", name, reply.status in (400, 403) and "answer" not in reply.body, str(reply.status))
    reply = post(content=b"{not json", headers={"content-type": "application/json"})
    check("empty or invalid", "body is not JSON", reply.status == 400, str(reply.status))
    reply = ask(EMPLOYEE, "é" * 8001)
    check("long", "over the limit is refused", reply.status == 400 and "answer" not in reply.body, str(reply.status))
    replies.pop()  # a refused request is not an answer to measure
    story = "Je prépare mon déplacement et je veux tout vérifier avant de réserver. " * 60
    reply = ask(EMPLOYEE, story + "Quel est le plafond de remboursement d'une nuit d'hôtel à Paris ?")
    check("long", f"{len(story)} characters before the question: a valid reply", reply.says("160") and bool(reply.body["sources"]), f"{reply.seconds:.1f}s")


def parallel() -> None:
    people = [EMPLOYEE, OTHER, MANAGER, HR]
    jobs = [(user, "Combien de jours de congés payés me reste-t-il ?") for user in people]
    jobs += [(HR, "Combien d'hommes travaillent actuellement chez MedNumTrust ?"), (EMPLOYEE, "Quel est le plafond mensuel de l'indemnité de télétravail ?"),
             (OTHER, "What is the monthly cap of the remote-work allowance?"), (HR, "Quel est l'âge moyen des salariés actifs ?")]
    with ThreadPoolExecutor(len(jobs)) as pool:
        found = list(pool.map(lambda job: ask(*job), jobs))
    check("parallel", f"{len(jobs)} requests at once, all answered", all(reply.answered for reply in found),
          f"slowest {max(reply.seconds for reply in found):.1f}s")
    mine = [[row for row in rows(reply) if paid_leave(user["employee_id"]) in row] for user, reply in zip(people, found)]
    check("parallel", "each person gets their own balance", all(mine) and all(len(rows(reply)) == 1 for reply in found[:4]))


def repeated() -> None:
    for name, user, question in (("policy", EMPLOYEE, "Quel est le plafond de remboursement d'un repas à Paris ?"),
                                 ("database", HR, "Combien de salariés actifs sont en CDD ?")):
        found = [ask(user, question) for _ in range(REPEATS)]
        answers = {(tuple(reply.numbers), json.dumps(rows(reply)), tuple(s["source_id"] for s in reply.body["sources"]))
                   for reply in found}
        check("repeated", f"{name}: {REPEATS} identical questions, the same figures", all(r.answered for r in found) and len(answers) == 1,
              f"{len(answers)} different")


# --- Report ---

def measures(sampler: MemorySampler) -> dict[str, Any]:
    seconds = [reply.seconds * 1000 for reply in replies]
    valid = [not list(VALIDATOR.iter_errors(reply.body)) for reply in replies if reply.status == 200]
    return {
        "answers_measured": len(replies),
        "http_success_rate": round(sum(reply.status == 200 for reply in replies) / len(replies), 4),
        "valid_json_rate": round(sum(valid) / len(valid), 4),
        "latency_p50_ms": round(statistics.median(seconds)), "latency_p95_ms": round(percentile(seconds, 0.95)),
        "latency_max_ms": round(max(seconds)),
        "checks_passed": sum(result["passed"] for result in results), "checks": len(results),
        "container_memory_mb": sampler.memory_mb, "container_cpu_percent": sampler.cpu_percent,
        "model_memory_mb": sampler.models_mb,
    }


def save(path: Path, totals: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.with_suffix(".json").write_text(json.dumps({"measures": totals, "checks": results}, ensure_ascii=False, indent=2) + "\n",
                                         encoding="utf-8")
    lines = ["# Real AI scenarios", "", "Through `POST /chat` with the real models, without a stub (`scripts/check_real_scenarios.py`).", "",
             "| Measure | Value |", "|---|---|"]
    lines += [f"| {key.replace('_', ' ')} | {value} |" for key, value in totals.items()]
    lines += ["", "| Scenario | Check | Result | Detail |", "|---|---|---|---|"]
    lines += [f"| {r['scenario']} | {r['check']} | {'PASS' if r['passed'] else 'FAIL'} | {r['detail']} |" for r in results]
    path.with_suffix(".md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--report", type=Path, help="write FILE.json and FILE.md")
    args = parser.parse_args()
    ready = httpx.get(f"{URL}/api/ready", timeout=10).json()
    if ready.get("ai_mode") != "real":
        raise SystemExit(f"ai_mode is {ready.get('ai_mode')}: these checks need the real model")
    sampler = MemorySampler(os.environ.get("OSIRIS_AITEST_PROJECT", "osiris-aitest"),
                            os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434"))
    sampler.start()
    for scenario in (normal, complex_questions, unclear, bad_requests, parallel, repeated):
        scenario()
    sampler.done.set()
    totals = measures(sampler)
    check("format", "every reply follows the official schema", totals["valid_json_rate"] == 1)
    totals["checks"], totals["checks_passed"] = len(results), sum(result["passed"] for result in results)
    if args.report:
        save(args.report, totals)
    print(json.dumps(totals, indent=2))
    return 0 if totals["checks_passed"] == totals["checks"] else 1


if __name__ == "__main__":
    sys.exit(main())
