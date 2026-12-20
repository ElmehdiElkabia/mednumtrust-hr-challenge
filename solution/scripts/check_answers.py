"""Regression checks for group sizes, leave years, evidence and language preference. No language model.

  .venv/bin/python scripts/check_answers.py

Prints PASS/FAIL only: no personal data is shown.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from agent import _is_faithful  # noqa: E402
from answering import ModelReply, _evidence  # noqa: E402
from auth import UserContext  # noqa: E402
from database import close_pool, transaction  # noqa: E402
from countries import find_countries  # noqa: E402
from evidence import applicable_rows, missing_notes, supported, words  # noqa: E402
from guardrails import refusal_reason  # noqa: E402
from intents import fixed_tool, is_only_period, with_new_detail  # noqa: E402
from memory import language_request  # noqa: E402
from nl2sql.guard import AccessDenied, SqlRejected, check_period, check_sql, total_only  # noqa: E402
from nl2sql.pipeline import run_query  # noqa: E402
from remote_work import apply_policy  # noqa: E402
from tools.registry import ToolError, execute_tool  # noqa: E402

EMPLOYEE = UserContext(employee_id=35, role="employee")
MANAGER = UserContext(employee_id=25, role="manager")
HR = UserContext(employee_id=13, role="hr_admin")
results: list[bool] = []


def check(name: str, passed: bool) -> None:
    results.append(passed)
    print(("PASS  " if passed else "FAIL  ") + name)


def rows(sql: str, user: UserContext) -> list[list]:
    return run_query(check_sql(sql, user), user)["rows"]


def refused(sql: str, user: UserContext) -> bool:
    try:
        check_sql(sql, user)
    except (SqlRejected, AccessDenied):
        return True
    return False


def scalar(user: UserContext, sql: str, *values):
    with transaction(user) as conn:
        return conn.execute(sql, values).fetchone()[0]


# --- Groups of at least five people ---
BY_DEPARTMENT = ("SELECT d.name, COUNT(*) AS people FROM employees e JOIN departments d "
                 "ON d.department_id = e.department_id WHERE e.termination_date IS NULL GROUP BY d.name")
everyone = {name: people for name, people in rows(BY_DEPARTMENT, HR)}
small = {name for name, people in everyone.items() if people < 5}
check("the data has a department of four people, and one of five", {4, 5} <= set(everyone.values()))
check("HR sees every department", len(everyone) == 10)
for user in (EMPLOYEE, MANAGER):
    shown = {name for name, _ in rows(BY_DEPARTMENT, user)}
    check(f"{user.role}: the department of four is hidden, all others stay", shown == set(everyone) - small)
    for name in small:
        one_group = ("SELECT COUNT(*) FROM employees e JOIN departments d ON d.department_id = e.department_id "
                     f"WHERE e.termination_date IS NULL AND d.name = '{name.replace(chr(39), chr(39) * 2)}'")
        check(f"{user.role}: no count for the department of four alone", rows(one_group, user) == [])
        doubled = one_group.replace("WHERE", "JOIN employees x ON x.department_id = e.department_id WHERE")
        check(f"{user.role}: a join that repeats people does not help", rows(doubled, user) == [])
for trick in (
    "SELECT SUM(CASE WHEN department_id = 1 THEN 1 ELSE 0 END) FROM employees",
    "SELECT COUNT(*) FILTER (WHERE department_id = 1) FROM employees",
    "SELECT (SELECT COUNT(*) FROM employees WHERE department_id = 1) AS n FROM sites",
    "SELECT department_id, COUNT(*) OVER (PARTITION BY department_id) FROM employees",
):
    check(f"employee: refused: {trick[:62]}", refused(trick, EMPLOYEE))
check("employee: the directory still lists people",
      len(rows("SELECT e.first_name, e.last_name FROM employees e WHERE e.department_id = 1 "
               "AND e.termination_date IS NULL", EMPLOYEE)) == 4)

# --- Average salary of a manager's own team ---
average = scalar(MANAGER, "SELECT average_salary FROM hr.my_team_salary")
check("manager of ten gets one average", average is not None and average > 0)
check("employee gets no team average", scalar(EMPLOYEE, "SELECT count(*) FROM hr.my_team_salary") == 0)
too_small = scalar(HR, "SELECT manager_id FROM hr.employees WHERE termination_date IS NULL "
                       "AND contract_type IN ('CDI', 'CDD') AND manager_id IS NOT NULL "
                       "GROUP BY manager_id HAVING count(*) = 4 LIMIT 1")
check("manager of four people on CDI/CDD gets no average",
      scalar(UserContext(employee_id=too_small, role="manager"), "SELECT count(*) FROM hr.my_team_salary") == 0)
check("manager still cannot query salaries", refused("SELECT AVG(base_salary) FROM current_salaries", MANAGER))
check("manager may ask for the team average", refusal_reason(MANAGER, "What is the average salary of my team?") is None)
for question in ("Quel est le salaire moyen de mon équipe sauf Lucas ?", "Quel est le salaire de Lucas Fournier ?",
                 "Quel est le salaire moyen de l'équipe Data ?"):
    check(f"manager refused: {question}", refusal_reason(MANAGER, question) is not None)
check("employee may not ask for a team average",
      refusal_reason(EMPLOYEE, "Quel est le salaire moyen de mon équipe ?") is not None)
try:
    execute_tool("get_my_team_salary", {}, EMPLOYEE)
    check("the team salary tool is closed to employees", False)
except ToolError:
    check("the team salary tool is closed to employees", True)

# --- Leave of the right year and person ---
REMAINING = ("SELECT accrued_days + carried_over_days - taken_days FROM hr.leave_balances "
             "WHERE employee_id = 35 AND leave_type_code = 'CP' AND year = %s")
for year, question in ((2025, "How many paid leave days did I have left in 2025?"),
                       (2025, "Combien de jours de CP me restait-il l'an dernier ?"),
                       (2026, "Combien de jours de congés payés me reste-t-il ?")):
    tool, arguments = fixed_tool(question, EMPLOYEE)
    balances = execute_tool(tool, arguments, EMPLOYEE)["balances"]
    check(f"the balance is the one of {year}: {question[:45]}",
          [(b["year"], b["remaining_days"]) for b in balances] == [(year, scalar(EMPLOYEE, REMAINING, year))])
tool, arguments = fixed_tool("Combien de jours de congés payés me restait-il en 2019 ?", EMPLOYEE)
check("a year without data gives no balance", execute_tool(tool, arguments, EMPLOYEE)["balances"] == [])
report = {"person": "Lucas Fournier", "years": [2026], "leave_type": "CP"}
check("manager reads the leave of a direct report", len(execute_tool("get_report_leave_balance", report, MANAGER)["balances"]) == 1)
check("manager does not read the leave of someone else",
      execute_tool("get_report_leave_balance", {**report, "person": "Yasmine Dubois"}, MANAGER)["balances"] == [])

for arguments, expected in (({"years": ""}, [2026]), ({"years": "2025"}, [2025]), ({"years": [2025, 2026]}, [2025, 2026])):
    check(f"leave years written as {arguments['years']!r}",
          execute_tool("get_my_leave_balance", arguments, EMPLOYEE)["years"] == expected)

# --- Evidence ---
SHARING = {"title": "Annonce", "section": "Mesures", "content": "Versement d'une prime de partage de 450 € en juin."}
LEAVE = {"title": "Congés", "section": "Événements familiaux", "content": "Événement: Naissance | Durée (jours ouvrés): 3"}


def cited(question: str, answer: str, *passages: dict) -> list[dict]:
    return _evidence(ModelReply(found=True, sources=[1], answer=answer), question, list(passages))


check("a profit-sharing bonus proves no birth bonus",
      cited("Quel est le montant de la prime de naissance ?", "La prime est de 450 €.", SHARING, LEAVE) == [])
check("the bonus that exists is cited",
      cited("Quel est le montant de la prime de partage ?", "La prime de partage est de 450 €.", SHARING, LEAVE) == [SHARING])
VOUCHERS = {"title": "FAQ RH", "section": "Titres-restaurant",
            "content": "Carte créditée de 10 € par jour travaillé, aussi en télétravail."}
check("a meal voucher proves no telework allowance",
      cited("What is the daily telework allowance?", "The allowance is 10 € per day.", VOUCHERS) == [])
check("days do not prove euros", not supported("Vous recevez 3 €.", LEAVE["content"], "Quel montant ?"))
check("a number of the question proves nothing",
      not supported("Yes, the cap is €80.", "Le plafond est de 56 €.", "Is the cap €80?"))
check("a stated seniority may be repeated",
      supported("Avec 12 ans d'ancienneté : 2 jours.", "2 jours", "Combien de jours pour 12 ans d'ancienneté ?"))
TABLE = ("Métiers: Ingénierie, Data | Jours max / semaine: 3 | Remarque: Présence obligatoire le mardi\n"
         "Métiers: Support | Jours max / semaine: 2 | Remarque: Selon planning")
row = applicable_rows(TABLE, words("Combien de jours de télétravail pour les ingénieurs ?"))
check("only the row of the job is read", row == TABLE.split("\n")[0])
check("the condition of the row is not lost", len(missing_notes("Trois jours par semaine.", row)) == 1)

# --- Numbers of a query result ---
for sentence, expected in (("Il reste 12 jours.", True), ("Il reste 112 jours.", False),
                           ("Il reste 12 jours et 4 jours de plus.", False)):
    check(f"{'kept' if expected else 'replaced'}: {sentence}",
          _is_faithful(sentence, {"remaining_days": "12"}, "Combien de jours ?") is expected)

# --- What the question did not ask for ---
PERIOD = "SELECT source, COUNT(*) FROM applications WHERE last_update >= '2026-01-01' GROUP BY source"
try:
    check_period(PERIOD, "How many applications per source?")
    check("an invented period is refused", False)
except SqlRejected:
    check("an invented period is refused", True)
check_period(PERIOD, "How many applications per source in 2026?")
check("a period in the question is accepted", True)
try:
    rows("SELECT e.base_salary FROM employees e", HR)
    check("a column of another table gives a useful error", False)
except SqlRejected as exc:
    check("a column of another table gives a useful error", "current_salaries" in str(exc))
GROUPED = "SELECT title, COUNT(*) FROM trainings GROUP BY title"
check("one number when no group is asked", "GROUP BY" not in total_only(GROUPED, "Combien de formations ?"))
check("groups stay when they are asked", total_only(GROUPED, "Combien de formations par titre ?") == GROUPED)

AVERAGE = "SELECT AVG(s.base_salary) FROM current_salaries s GROUP BY s.grade"
check("numbers without their group become one number",
      "GROUP BY" not in total_only(AVERAGE, "Quel est le salaire moyen des cadres ?"))
check("a ranking keeps its groups", "GROUP BY" in total_only(f"{AVERAGE} ORDER BY 1 DESC LIMIT 1", "Quel grade gagne le plus ?"))

# --- Follow-ups completed without the language model ---
BALANCE, NAMED = "What was my paid leave balance last year?", "Combien de CP reste-t-il à Lucas Fournier en 2025 ?"
for message, previous, expected in (
        ("And for 2026?", BALANCE, "What was my paid leave balance for 2026?"),
        ("Et pour 2026 ?", NAMED, "Combien de CP reste-t-il à Lucas Fournier en 2026 ?"),
        ("Et les RTT ?", NAMED, "Combien de RTT reste-t-il à Lucas Fournier en 2025 ?"),
        ("Et mes RTT ?", NAMED, None),  # the person changes too
        ("Et les RTT ?", "Quel est le taux de turnover en 2025 ?", None),
        ("Et les congés sans solde ?", BALANCE, None),
        ("And for Lucas in 2026?", BALANCE, None),
        ("And my colleague's balance?", BALANCE, None),
        ("What is the hotel limit for 2026?", BALANCE, None),
        ("Et en 2024 ?", "Effectif au 1er janvier 2025 ?", "Effectif au 1er janvier 2024 ?"),
        ("Et le jeudi ?", "Puis-je télétravailler le mardi ?", "Puis-je télétravailler le jeudi ?"),
        ("And on Tuesday?", "Can I work from home on Monday and Friday?", None)):
    check(f"follow-up {message} after {previous}", with_new_detail(message, previous) == expected)
check("a period alone is not a question", is_only_period("Et pour 2026 ?") and not is_only_period("Mon solde pour 2026 ?"))

# --- Remote work: the normal route keeps everything that is not a rule about a country or about days ---
check("countries keep their spelling", find_countries("depuis l'Espagne ou l'Irlande du Nord") == {"Espagne": True, "Irlande du Nord": False})
check("an unknown place is not guessed", find_countries("from Zubrowka, Madrid or Tunis") == {})
for question in ("Combien de salariés actifs sont en télétravail complet ?", "Quels salariés peuvent télétravailler le mardi ?",
                 "Quelle est l'indemnité si je peux télétravailler le lundi ?", "Puis-je prendre un congé le lundi ?",
                 "Je travaille en Tunisie, ai-je droit à des jours fériés ?", "Peut-on télétravailler depuis la France ?",
                 "Can I work from home on Monday if I come to the office on Tuesday?"):
    check(f"not a remote-work rule: {question}", apply_policy(question, EMPLOYEE, "French") is None)

# --- Language preference ---
for message, expected in (("From now on, please answer in English.", "English"),
                          ("Désormais, réponds-moi en français.", "French"),
                          ("Is the onboarding always held in English?", None),
                          ("Le support doit toujours répondre en anglais.", None),
                          ("Réponds toujours en français, pas en anglais.", "French")):
    check(f"language preference {expected}: {message}", language_request(message) == expected)

close_pool()
print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
