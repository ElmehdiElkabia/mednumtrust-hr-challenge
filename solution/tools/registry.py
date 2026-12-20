"""The only tools the model may call, with the permission each one needs."""
from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Annotated, Any, Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from auth import Role, UserContext
from database import DatabaseError
from llm import ModelError
from nl2sql.guard import SqlRejected
from nl2sql.pipeline import query_hr_data
from timing import step
from tools.sql_tools import (check_database_health, get_active_employee_count, get_grade_range, get_my_leave_balance,
                             get_my_profile, get_my_salary, get_my_team_salary, get_report_leave_balance)
from tools.vector_tools import EmbeddingError, search_documents

ROLE_PERMISSIONS: dict[Role, set[str]] = {
    "employee": {"hr:aggregates", "hr:query", "leave:own", "salary:own", "profile:own", "documents:search"},
    "manager": {"hr:aggregates", "hr:query", "leave:own", "leave:others", "salary:own", "salary:team", "profile:own",
                "documents:search"},
    "hr_admin": {"hr:aggregates", "hr:query", "leave:own", "leave:others", "salary:own", "profile:own", "documents:search"},
}
# "system:diagnostics" belongs to no chat role, so the model can never call check_database_health.
# Internal code calls that function directly.


class ToolError(Exception):
    """A tool call was refused or failed. The message is safe to give back to the model.

    `reason` is a short code for the logs, without any value from the question or the database.
    """

    def __init__(self, message: str, reason: str = "invalid_call") -> None:
        super().__init__(message)
        self.reason = reason


class NoArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchArguments(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=500, description="The question to search for.")


class LeaveArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    years: list[Annotated[int, Field(ge=2000, le=2100)]] | None = Field(
        default=None, min_length=1, max_length=5, description="Calendar years. Leave out for the current year.")
    leave_type: Literal["CP", "RTT"] | None = Field(
        default=None, description="CP for paid leave (congés payés), RTT for RTT days. Leave out for both.")

    @field_validator("years", "leave_type", mode="before")
    @classmethod
    def _empty_means_left_out(cls, value: Any) -> Any:
        """The model often writes "" or [] for an argument it does not need."""
        return None if value in ("", []) else value

    @field_validator("years", mode="before")
    @classmethod
    def _one_year(cls, value: Any) -> Any:
        return [value] if isinstance(value, int | str) and value != "" else value


class SalaryArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    as_of: dt.date | None = Field(default=None, description="The day asked about. Leave out for the current salary.")


class GradeArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")

    grade: str = Field(pattern=r"^G\d$", description="A grade of the salary grid, for example G3.")


class PersonLeaveArguments(LeaveArguments):
    person: str = Field(min_length=3, max_length=100, description="First name and last name.")


@dataclass(frozen=True)
class Tool:
    function: Callable[..., dict[str, Any]]
    description: str
    arguments: type[BaseModel]
    permission: str


TOOLS: dict[str, Tool] = {
    "get_active_employee_count": Tool(
        function=get_active_employee_count,
        description=(
            "Company-wide headcount: the number of currently active employees in the whole company "
            "(salariés actifs, effectif). Not about one person's own data. Takes no arguments."
        ),
        arguments=NoArguments,
        permission="hr:aggregates",
    ),
    "get_my_leave_balance": Tool(
        function=get_my_leave_balance,
        description=(
            "The remaining leave days of the person asking, by leave type "
            "(congés payés, RTT, jours de congé restants). Only the asker's own balance."
        ),
        arguments=LeaveArguments,
        permission="leave:own",
    ),
    "get_report_leave_balance": Tool(
        function=get_report_leave_balance,
        description="The remaining leave days of a named person: a member of the manager's team, or anyone for HR.",
        arguments=PersonLeaveArguments,
        permission="leave:others",
    ),
    "get_my_team_salary": Tool(
        function=get_my_team_salary,
        description=(
            "The average salary of the manager's own team (salaire moyen de mon équipe). "
            "Never an individual salary. Takes no arguments."
        ),
        arguments=NoArguments,
        permission="salary:team",
    ),
    "get_my_salary": Tool(
        function=get_my_salary,
        description="The annual base salary of the person asking on a given day (mon salaire). Only the asker's own salary.",
        arguments=SalaryArguments,
        permission="salary:own",
    ),
    "get_grade_range": Tool(
        function=get_grade_range,
        description="The minimum and maximum salary of one grade in the public grid (fourchette de salaire d'un grade).",
        arguments=GradeArguments,
        permission="profile:own",
    ),
    "search_documents": Tool(
        function=search_documents,
        description=(
            "Search the published HR documents (policies, procedures, guides) and return the most "
            "relevant passages with their source. Use it for questions about company rules."
        ),
        arguments=SearchArguments,
        permission="documents:search",
    ),
    "get_my_profile": Tool(
        function=get_my_profile,
        description=(
            "Job facts about the person asking: hire date, seniority, contract, job family, grade, site. "
            "Takes no arguments."
        ),
        arguments=NoArguments,
        permission="profile:own",
    ),
    "query_hr_data": Tool(
        function=query_hr_data,
        description=(
            "Answer a question about HR data (employees, departments, leave, trainings, recruitment) with a "
            "checked read-only query limited to what the person may see."
        ),
        arguments=SearchArguments,
        permission="hr:query",
    ),
    "check_database_health": Tool(
        function=check_database_health,
        description="Check that the database is reachable. For administrators only.",
        arguments=NoArguments,
        permission="system:diagnostics",
    ),
}


def _allowed_tools(user: UserContext) -> dict[str, Tool]:
    granted = ROLE_PERMISSIONS[user.role]
    return {name: tool for name, tool in TOOLS.items() if tool.permission in granted}


def tool_schemas(user: UserContext) -> list[dict[str, Any]]:
    """Tool definitions in the Ollama/OpenAI function format, limited to what this user may call."""
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": tool.description,
                "parameters": tool.arguments.model_json_schema(),
            },
        }
        for name, tool in _allowed_tools(user).items()
    ]


def execute_tool(name: str, arguments: Any, user: UserContext) -> dict[str, Any]:
    """Raises ToolError, or AccessDenied (nl2sql.guard) when the data exists but is not for this user."""
    tool = TOOLS.get(name) if isinstance(name, str) else None
    if tool is None:
        raise ToolError("Unknown tool.")
    if tool.permission not in ROLE_PERMISSIONS[user.role]:
        raise ToolError("This tool is not permitted for your role.")
    if not isinstance(arguments, dict):
        raise ToolError("Tool arguments must be an object.")
    try:
        validated = tool.arguments.model_validate(arguments)
    except ValidationError as exc:
        # Name only the tool's own fields: anything else is text chosen by the model.
        known = tool.arguments.model_fields
        fields = {str(e["loc"][0]) if e["loc"] and e["loc"][0] in known else "unexpected argument"
                  for e in exc.errors()}
        raise ToolError(f"Invalid arguments: {', '.join(sorted(fields))}.") from None
    try:
        with step(f"tool:{name}"):
            return tool.function(user, **validated.model_dump())
    except (DatabaseError, EmbeddingError, ModelError, SqlRejected) as exc:
        raise ToolError(str(exc), getattr(exc, "reason", type(exc).__name__)) from None
