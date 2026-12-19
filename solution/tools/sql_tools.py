"""Database tools with fixed SQL. The model never writes SQL and never supplies an identity."""
from __future__ import annotations

from typing import Any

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


def get_my_leave_balance(user: UserContext) -> dict[str, Any]:
    year = get_settings().reference_date.year
    # No WHERE employee_id here: row-level security filters on the identity set by transaction(user).
    with transaction(user) as conn:
        rows = conn.execute(
            "SELECT label, leave_type_code, remaining_days FROM chatbot.my_leave_balances"
            " WHERE year = %s ORDER BY leave_type_code",
            (year,),
        ).fetchall()
    result: dict[str, Any] = {
        "year": year,
        "balances": [
            {"leave_type": label, "code": code, "remaining_days": float(days)}
            for label, code, days in rows
        ],
    }
    if not rows:
        result["message"] = f"No leave balance found for {year}."
    return result


def check_database_health(user: UserContext | None = None) -> dict[str, Any]:
    return check_health()
