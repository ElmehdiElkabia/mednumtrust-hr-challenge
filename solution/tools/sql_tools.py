"""Database tools with fixed SQL. The model never writes SQL here and never supplies its own identity."""
from __future__ import annotations

import datetime as dt
from typing import Any

import psycopg

from auth import UserContext
from config import get_settings
from database import check_health, transaction


def get_active_employee_count(user: UserContext) -> dict[str, Any]:
    with transaction(user) as conn:
        row = conn.execute("SELECT active_employees FROM chatbot.active_employee_count").fetchone()
    as_of = get_settings().reference_date.isoformat()
    if row is None:
        # The view hides counts below 5 people (access rules).
        return {"active_employees": None, "as_of": as_of, "message": "The count is not available."}
    return {"active_employees": row[0], "as_of": as_of}


def _leave_balances(user: UserContext, query: str, values: dict[str, Any], years: list[int] | None,
                    leave_type: str | None) -> dict[str, Any]:
    years = years or [get_settings().reference_date.year]
    values = {**values, "years": years, "leave_type": leave_type}
    with transaction(user) as conn:
        rows = conn.execute(query, values).fetchall()
        shown = psycopg.ClientCursor(conn).mogrify(query, values)  # the same query with its values, for the reply
    result: dict[str, Any] = {
        "sql": shown,
        "years": years,
        "balances": [{"leave_type": label, "code": code, "year": year, "remaining_days": float(days)}
                     for label, code, year, days in rows],
    }
    if not rows:
        result["message"] = f"No leave balance found for {', '.join(map(str, years))}."
    return result


def get_my_leave_balance(user: UserContext, years: list[int] | None = None,
                         leave_type: str | None = None) -> dict[str, Any]:
    """The current year when no year is given, every leave type when no type is given."""
    # No condition on the employee: row-level security filters on the identity set by transaction(user).
    return _leave_balances(user, (
        "SELECT label, leave_type_code, year, remaining_days FROM chatbot.my_leave_balances"
        " WHERE year = ANY(%(years)s) AND (%(leave_type)s::text IS NULL OR leave_type_code = %(leave_type)s)"
        " ORDER BY year, leave_type_code"), {}, years, leave_type)


def get_report_leave_balance(user: UserContext, person: str, years: list[int] | None = None,
                             leave_type: str | None = None) -> dict[str, Any]:
    """Another person's balance. hr.leave_balances returns only the people this user may read."""
    return _leave_balances(user, (
        "SELECT t.label, b.leave_type_code, b.year, b.accrued_days + b.carried_over_days - b.taken_days"
        " FROM hr.leave_balances b JOIN hr.employees e ON e.employee_id = b.employee_id"
        " JOIN hr.leave_types t ON t.leave_type_code = b.leave_type_code"
        " WHERE e.first_name || ' ' || e.last_name = %(person)s AND b.year = ANY(%(years)s)"
        " AND (%(leave_type)s::text IS NULL OR b.leave_type_code = %(leave_type)s)"
        " ORDER BY b.year, b.leave_type_code"), {"person": person}, years, leave_type)


def get_my_team_salary(user: UserContext) -> dict[str, Any]:
    """Average salary of the manager's own team. The view gives nothing for fewer than five people."""
    sql = "SELECT average_salary FROM hr.my_team_salary"
    with transaction(user) as conn:
        row = conn.execute(sql).fetchone()
    return {"sql": sql, "average_salary": int(row[0]) if row else None}


def get_my_salary(user: UserContext, as_of: dt.date | None = None) -> dict[str, Any]:
    """The annual base salary of the person asking that was in force on a day: the latest one already in effect.

    Today is the reference date. A later day has no row: raises are not known in advance.
    """
    today = get_settings().reference_date
    day = as_of or today
    query = ("SELECT base_salary, effective_date FROM hr.salaries"
             " WHERE employee_id = %(me)s AND effective_date <= %(day)s AND %(day)s <= %(today)s"
             " ORDER BY effective_date DESC LIMIT 1")
    values = {"me": user.employee_id, "day": day, "today": today}  # HR can read every row of the view, hence "me"
    with transaction(user) as conn:
        row = conn.execute(query, values).fetchone()
        shown = psycopg.ClientCursor(conn).mogrify(query, values)
    return {"sql": shown, "as_of": day, "base_salary": float(row[0]) if row else None, "effective_date": row[1] if row else None}


def get_grade_range(user: UserContext, grade: str) -> dict[str, Any]:
    """The salary range of a grade, from the public salary grid. It says nothing about the pay of anyone."""
    query = "SELECT status_label, min_salary, max_salary FROM hr.salary_grid WHERE grade = %(grade)s"
    with transaction(user) as conn:
        row = conn.execute(query, {"grade": grade}).fetchone()
        shown = psycopg.ClientCursor(conn).mogrify(query, {"grade": grade})
    return {"sql": shown, "status_label": row[0] if row else None,
            "min_salary": float(row[1]) if row else None, "max_salary": float(row[2]) if row else None}


def get_my_profile(user: UserContext) -> dict[str, Any]:
    """Job facts about the person asking, to apply a policy to their own case."""
    sql = ("SELECT hire_date, contract_type, job_title, job_family, grade, status_label, department, site, work_mode, fte,"
           " country FROM hr.my_profile")
    with transaction(user) as conn:
        cursor = conn.execute(sql)
        row = cursor.fetchone()
        columns = [column.name for column in cursor.description]
    if row is None:
        return {"sql": sql, "columns": columns, "rows": [], "profile": {}, "country": None}
    values = [value if isinstance(value, str) else str(value) for value in row]
    hired, today = row[0], get_settings().reference_date
    years = today.year - hired.year - ((today.month, today.day) < (hired.month, hired.day))
    facts = dict(zip(columns, values))
    return {"sql": sql, "columns": columns, "rows": [values], "country": facts.pop("country"),
            "profile": {**facts, "full_years_of_seniority": years}}


def check_database_health(user: UserContext | None = None) -> dict[str, Any]:
    return check_health()
