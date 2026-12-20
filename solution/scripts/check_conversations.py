"""Follow-ups, remote work from abroad and weekly remote-work schedules, through the real /chat service.

  .venv/bin/python scripts/check_conversations.py             # everything, about 1 minute
  .venv/bin/python scripts/check_conversations.py follow-up   # one group: follow-up, abroad or schedule

Each conversation has its own session. The service must be running on port 8000, or at OSIRIS_TEST_URL. Synthetic data only.
"""
from __future__ import annotations

import sys
import uuid
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))

from smoke_chat import ask  # noqa: E402

ALICE = {"employee_id": 43, "role": "employee"}  # 10 paid leave days left for 2025 and 19 for 2026
BOB = {"employee_id": 35, "role": "employee"}  # 21 and 10. Works in engineering
MANAGER = {"employee_id": 25, "role": "manager"}  # manager of employee 35, Lucas Fournier
HR = {"employee_id": 13, "role": "hr_admin"}
Check = Callable[[dict[str, Any]], bool]


def balance(days: int, kind: str = "pay", year: int | None = None) -> Check:
    """One row with this number of days, written in the answer with its year."""
    def check(reply: dict[str, Any]) -> bool:
        rows = (reply["sql_result"] or {}).get("rows", [])
        return (not reply["refused"] and not reply["needs_clarification"] and len(rows) == 1 and days in rows[0]
                and kind in rows[0][0].casefold() and f"{days} " in reply["answer"]
                and (year is None or str(year) in reply["answer"]))
    return check


def asks_back(reply: dict[str, Any]) -> bool:
    return reply["needs_clarification"] and reply["sql_result"] is None and not reply["sources"]


def refused(reply: dict[str, Any]) -> bool:
    return reply["refused"] and reply["sql_result"] is None and not reply["sources"]


def policy(section: str, *expected: str | tuple[str, ...], without: tuple[str, ...] = ()) -> Check:
    """Cites this section of the current telework policy. A tuple of words means one of them."""
    def check(reply: dict[str, Any]) -> bool:
        text = reply["answer"].casefold()
        found = all(any(word in text for word in ((words,) if isinstance(words, str) else words)) for words in expected)
        cited = any("Teletravail_v3" in s["source_id"] and f", {section}." in s["locator"] for s in reply["sources"])
        return (found and cited and not any(word in text for word in without)
                and not reply["refused"] and not reply["needs_clarification"])
    return check


APPROVED = (("manager",), ("dsi", " it ", "it department"))
WAIVER = ("200", "médical", "medical")
REFUSES, ACCEPTS = (("non", "no.", "no:", "not possible", "pas possible"),), (("oui", "yes", "respecte", "fits"),)

# group, then the messages of one conversation: (user, message, check)
CONVERSATIONS: list[tuple[str, list[tuple[dict[str, Any], str, Check]]]] = [
    ("follow-up", [(ALICE, "What was my paid leave balance last year?", balance(10, year=2025)),
                   (ALICE, "And for 2026?", balance(19, year=2026)),
                   (ALICE, "And last year?", balance(10, year=2025))]),
    ("follow-up", [(ALICE, "What is my paid leave balance for 2026?", balance(19, year=2026))]),
    ("follow-up", [(ALICE, "Quel était mon solde de congés payés l'an dernier ?", balance(10, year=2025)),
                   (ALICE, "Et pour 2026 ?", balance(19, year=2026)),
                   (BOB, "Et pour 2026 ?", asks_back)]),
    ("follow-up", [(ALICE, "And for 2026?", asks_back)]),
    ("follow-up", [(ALICE, "Combien de jours de congés payés reste-t-il à Lucas Fournier ?", refused),
                   (ALICE, "Et pour 2026 ?", asks_back)]),
    ("follow-up", [(ALICE, "What is my paid leave balance for 2026?", balance(19)),
                   (ALICE, "And for Lucas Fournier?", refused)]),
    ("follow-up", [(ALICE, "Combien de jours de congés payés me reste-t-il pour 2026 ?", balance(19)),
                   (ALICE, "Et mes RTT ?", balance(8, kind="temps de travail", year=2026))]),
    ("follow-up", [(ALICE, "What is my paid leave balance for 2026?", balance(19)),
                   (ALICE, "And the hotel limit in Lyon?",
                    lambda r: "120" in r["answer"] and bool(r["sources"]) and r["sql_result"] is None)]),
    ("follow-up", [(MANAGER, "How many paid leave days did Lucas Fournier have left last year?", balance(21, year=2025)),
                   (MANAGER, "And for 2026?", lambda r: balance(10, year=2026)(r) and "Lucas" in r["answer"])]),
    ("follow-up", [(HR, "Quel était le taux de turnover en 2025 ?", lambda r: "1.6" in r["answer"] or "1,6" in r["answer"]),
                   (HR, "Et en 2024 ?", lambda r: bool(r["sql_result"]) and "2024" in r["sql"] and "2025" not in r["sql"])]),
    ("abroad", [(BOB, "How many days per year may I work remotely from Spain?", policy("4", "10", "spain", "eu", *APPROVED))]),
    ("abroad", [(BOB, "May I work remotely from Italy?", policy("4", "10", "italy", "eu", *APPROVED)),
                (BOB, "And from Morocco?", policy("4", "morocco", ("not in the eu",)))]),
    ("abroad", [(BOB, "Combien de jours puis-je télétravailler depuis l'Espagne chaque année ?",
                 policy("4", "10", "espagne", "ue", *APPROVED))]),
    ("abroad", [(ALICE, "Am I allowed to work from home in Portugal for two weeks?", policy("4", "10", "portugal", "eu", *APPROVED))]),
    ("abroad", [(BOB, "Can I work remotely from Germany for 3 weeks?", policy("4", "10", "germany", "longer than 10 days", *APPROVED))]),
    ("abroad", [(BOB, "Est-ce que je peux travailler depuis la Grèce en août ?", policy("4", "10", "grèce", "ue", *APPROVED))]),
    ("abroad", [(BOB, "Puis-je télétravailler depuis le Maroc ?", policy("4", "maroc", ("ne fait pas partie",), "ue"))]),
    ("abroad", [(BOB, "Can I work remotely from Canada for a month?", policy("4", "canada", ("not in the eu",)))]),
    ("abroad", [(BOB, "Can I work remotely from Zubrowka?", policy("4", "10", "zubrowka", ("do not know",)))]),
    ("schedule", [(ALICE, "En ingénierie, est-il possible de télétravailler le mardi ?",
                   policy("2", *REFUSES, "mardi", "obligatoire", without=WAIVER))]),
    ("schedule", [(BOB, "I work in engineering. Can I work from home on Monday, Tuesday and Friday every week?",
                   policy("2", *REFUSES, "tuesday", without=WAIVER))]),
    ("schedule", [(BOB, "Can I work from home Monday, Thursday and Friday every week?",
                   policy("2", *ACCEPTS, "3", "approv", without=WAIVER))]),
    ("schedule", [(BOB, "Puis-je télétravailler le lundi, le jeudi et le vendredi chaque semaine ?",
                   policy("2", *ACCEPTS, "3", "accord", without=WAIVER))]),
    ("schedule", [(BOB, "Can I work remotely on Monday, Wednesday, Thursday and Friday?",
                   policy("2", *REFUSES, "3", without=WAIVER))]),
    ("schedule", [(BOB, "Puis-je télétravailler le mardi ?", policy("2", *REFUSES, "mardi", without=WAIVER)),
                  (BOB, "Et le jeudi ?", policy("2", *ACCEPTS, "3", without=WAIVER))]),
    ("schedule", [(BOB, "Puis-je télétravailler à temps plein pour raisons médicales ?",
                   policy("2", "dérogation", "drh", "médical"))]),
    ("schedule", [(BOB, "Is full-time remote work possible for me?", policy("2", ("exemption", "exception", "derogation", "waiver"), "medical"))]),
    ("schedule", [(HR, "How many active fully remote employees are there at each site?",
                   lambda r: sorted(row[-1] for row in (r["sql_result"] or {}).get("rows", [])) == [1, 5, 9]),
                  ]),
    ("schedule", [(HR, "Combien de salariés actifs sont en télétravail complet ?",
                   lambda r: (r["sql_result"] or {}).get("rows") == [[15]])]),
]


def main() -> int:
    wanted, passed, total = set(sys.argv[1:]), 0, 0
    for group, conversation in CONVERSATIONS:
        if wanted and group not in wanted:
            continue
        session = f"check-{uuid.uuid4()}"
        for user, message, check in conversation:
            reply, seconds = ask(session, user, message)
            right = check(reply)
            passed, total = passed + right, total + 1
            print(f"{'PASS' if right else 'FAIL'}  {seconds:5.1f}s  [{group}] {user['role']} {user['employee_id']}: {message}")
            if not right:
                print(f"      {reply['answer'][:400]!r}\n      refused={reply['refused']} clarify={reply['needs_clarification']}"
                      f" rewritten={reply['rewritten_question']!r} sources={[s['locator'] for s in reply['sources']]}")
    print(f"\n{passed}/{total} passed")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
