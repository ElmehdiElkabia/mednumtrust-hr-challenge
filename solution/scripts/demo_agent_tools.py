"""Live demo: the LLM chooses a database tool, the registry runs it, the LLM answers.

  .venv/bin/python scripts/demo_agent_tools.py

One attempt per question, no retries. Expected tools are used only to grade the result afterwards;
they are never sent to the model.
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Any

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

import ollama  # noqa: E402

from auth import Role, UserContext  # noqa: E402
from check_environment import safe  # noqa: E402
from config import get_settings  # noqa: E402
from database import close_pool  # noqa: E402
from temporary_documents import temporary_documents  # noqa: E402
from tools.registry import ToolError, execute_tool, tool_schemas  # noqa: E402

EVAL_CONFIG = SOLUTION_DIR.parent / "eval" / "eval_config.json"
SYSTEM_PROMPT = (
    "You are an HR assistant. Use a tool for any HR figure and never invent numbers. "
    "Answer in the user's language, in at most one short sentence."
)

# (question, role, tool expected for grading only)
CASES = [
    ("Combien de salariés actifs avons-nous ?", "hr_admin", "get_active_employee_count"),
    ("How many active employees do we have?", "manager", "get_active_employee_count"),
    ("Combien de jours de congés payés me reste-t-il ?", "employee", "get_my_leave_balance"),
    ("Combien de jours de congés payés me reste-t-il ?", "manager", "get_my_leave_balance"),
]
ALL_ROLES = ["employee", "manager", "hr_admin"]
REMOTE_POLICY = "RH-Politiques/Politique_Teletravail_v3_2026.pdf"


def load_personas() -> dict[Role, UserContext]:
    raw = json.loads(EVAL_CONFIG.read_text(encoding="utf-8"))["personas"]["dev"]
    return {role: UserContext(employee_id=employee_id, role=role) for role, employee_id in raw.items()}


def relevant_number(tool_name: str, result: dict[str, Any]) -> float | None:
    if tool_name == "get_active_employee_count":
        return result.get("active_employees")
    for balance in result.get("balances", []):
        if balance["code"] == "CP":
            return balance["remaining_days"]
    return None


def contains_number(text: str, value: float) -> bool:
    forms = {f"{value:g}", f"{value:.1f}", f"{value:.1f}".replace(".", ",")}
    return any(re.search(rf"(?<![\d.,]){re.escape(f)}(?!\d|[.,]\d)", text) for f in forms)


def run_case(client: ollama.Client, question: str, user: UserContext, expected_tool: str) -> bool:
    settings = get_settings()
    options = {"temperature": settings.llm_temperature, "num_ctx": settings.llm_context_length}
    print(f"\nQuestion: {question}\n  persona: {user.role} (employee {user.employee_id})")
    start = time.time()
    messages: list[Any] = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": question}]
    first = client.chat(model=settings.llm_model, messages=messages, tools=tool_schemas(user),
                        options=options, keep_alive="2m")
    calls = first.message.tool_calls or []
    if not calls:
        print(f"  tool requested: none. Model said: {(first.message.content or '').strip()[:200]!r}")
        print("  FAIL: no tool call")
        return False
    messages.append(first.message)
    names, last_result = [], {}
    for call in calls:
        name, arguments = call.function.name, dict(call.function.arguments or {})
        names.append(name)
        print(f"  tool requested: {name} {arguments}")
        try:
            last_result = execute_tool(name, arguments, user)
            print(f"  tool result: {last_result}")
            content = json.dumps(last_result, default=str)
        except ToolError as exc:
            print(f"  tool refused: {exc}")
            content = json.dumps({"error": str(exc)})
        messages.append({"role": "tool", "tool_name": name, "content": content})
    final = client.chat(model=settings.llm_model, messages=messages, options=options, keep_alive="2m")
    answer = (final.message.content or "").strip()
    print(f"  final answer: {answer}\n  time: {time.time() - start:.1f}s")

    if names != [expected_tool]:
        print(f"  FAIL: expected tool {expected_tool}, model chose {names}")
        return False
    number = relevant_number(expected_tool, last_result)
    if number is None:
        print("  FAIL: the tool did not return the expected figure")
        return False
    if not contains_number(answer, number):
        print(f"  FAIL: the final answer does not contain the tool figure ({number})")
        return False
    print("  PASS")
    return True


def run_search_demo(client: ollama.Client, user: UserContext) -> bool:
    print("\nSemantic search with temporary documents")
    settings = get_settings()
    # The Mac has little memory: free the chat model before the embedding model loads.
    client.generate(model=settings.llm_model, keep_alive=0)
    docs = [
        {"name": "teletravail", "title": "Politique de télétravail", "allowed_roles": ALL_ROLES,
         "content": "Le télétravail est possible jusqu'à deux jours par semaine après accord du responsable. "
                    "Le salarié travaille depuis son domicile avec le matériel fourni par l'entreprise."},
        {"name": "frais", "title": "Notes de frais", "allowed_roles": ALL_ROLES,
         "content": "Les notes de frais de déplacement sont déposées dans l'outil de dépenses "
                    "avant la fin du mois suivant, avec les justificatifs."},
        {"name": "formation", "title": "Plan de formation", "allowed_roles": ALL_ROLES,
         "content": "Chaque salarié peut demander une formation lors de l'entretien annuel. "
                    "Le plan de développement est validé par le responsable RH."},
        {"name": "teletravail_archive", "title": "Ancienne politique de télétravail", "status": "archived",
         "allowed_roles": ALL_ROLES,
         "content": "Le travail à distance depuis le domicile est autorisé trois jours par semaine "
                    "avec l'accord du responsable (ancienne règle)."},
        {"name": "teletravail_reserve", "title": "Télétravail des dirigeants", "allowed_roles": ["hr_admin"],
         "content": "Les dirigeants peuvent travailler depuis leur domicile autant de jours par semaine "
                    "qu'ils le souhaitent."},
    ]
    question = "Combien de jours par semaine puis-je travailler depuis chez moi ?"
    with temporary_documents(docs) as prefix:
        result = execute_tool("search_documents", {"question": question}, user)["results"]
        print(f"  question: {question}\n  user role: {user.role}")
        names = []
        for rank, item in enumerate(result, 1):
            name = item["source_id"].removeprefix(prefix)
            names.append(name)
            print(f"  {rank}. {name}  similarity={item['similarity']}")
    # Once the real documents are ingested, the real policy may come before the temporary one.
    ok = bool(names) and names[0] in ("teletravail", REMOTE_POLICY) and not {"teletravail_archive", "teletravail_reserve"} & set(names)
    print("  PASS" if ok else f"  FAIL: ranking was {names}")
    return ok


def main() -> int:
    settings = get_settings()
    client = ollama.Client(host=settings.ollama_base_url, timeout=settings.llm_timeout)
    personas = load_personas()
    outcomes = []
    try:
        for question, role, expected_tool in CASES:
            try:
                outcomes.append(run_case(client, question, personas[role], expected_tool))
            except Exception as exc:
                print(f"  FAIL: {safe(exc)}")
                outcomes.append(False)
        try:
            outcomes.append(run_search_demo(client, personas["employee"]))
        except Exception as exc:
            print(f"  FAIL: {safe(exc)}")
            outcomes.append(False)
    finally:
        close_pool()
    print(f"\nTotal: {sum(outcomes)}/{len(outcomes)} passed")
    return 0 if all(outcomes) else 1


if __name__ == "__main__":
    sys.exit(main())
