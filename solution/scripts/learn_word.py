"""Teach one invented word through POST /feedback, or ask for it. Used by test-faults.sh before and after a restart.

  learn_word.py teach    prints the learning status
  learn_word.py ask      prints "right" when the count equals the one of the reference file
"""
from __future__ import annotations

import os
import sqlite3
import sys
import uuid
from pathlib import Path

import httpx

URL = os.environ.get("OSIRIS_TEST_URL", "http://127.0.0.1:8000")
DATABASE = Path(__file__).resolve().parents[2] / "data" / "hris" / "mednumtrust_hr.db"
HR = {"employee_id": 13, "role": "hr_admin"}
QUESTION = "Combien y a-t-il de Sentinelles ?"
DEFINITION = "Une « Sentinelle » est une personne embauchée entre le 1er avril 2021 et le 31 mars 2022 et toujours en poste."
SAME_BY_HAND = ("SELECT COUNT(*) FROM employees WHERE hire_date BETWEEN '2021-04-01' AND '2022-03-31'"
                " AND termination_date IS NULL")


def chat(session: str) -> dict:
    return httpx.post(f"{URL}/chat", timeout=60, json={"session_id": session, "user": HR, "message": QUESTION}).json()


if __name__ == "__main__":
    session = f"restart-{uuid.uuid4()}"
    reply = chat(session)
    if sys.argv[1] == "teach":
        body = httpx.post(f"{URL}/feedback", timeout=60, json={
            "session_id": session, "user": HR, "message_id": reply.get("message_id"), "rating": -1, "correction": DEFINITION}).json()
        print(body.get("learning_status", "error"))
    else:
        with sqlite3.connect(f"file:{DATABASE}?mode=ro", uri=True) as db:
            expected = db.execute(SAME_BY_HAND).fetchone()[0]
        print("right" if (reply.get("sql_result") or {}).get("rows") == [[expected]] else "wrong")
