"""The only tools the model may call, with the permission each one needs."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from auth import Role, UserContext
from database import DatabaseError
from tools.sql_tools import check_database_health, get_active_employee_count, get_my_leave_balance
from tools.vector_tools import EmbeddingError, search_documents

ROLE_PERMISSIONS: dict[Role, set[str]] = {
    "employee": {"hr:aggregates", "leave:own", "documents:search"},
    "manager": {"hr:aggregates", "leave:own", "documents:search"},
    "hr_admin": {"hr:aggregates", "leave:own", "documents:search"},
}
# "system:diagnostics" belongs to no chat role, so the model can never call check_database_health.
# Internal code calls that function directly.


class ToolError(Exception):
    """A tool call was refused or failed. The message is safe to give back to the model."""


class NoArguments(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchArguments(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=500, description="The question to search for.")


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
            "(congés payés, RTT, jours de congé restants). Only the asker's own balance. Takes no arguments."
        ),
        arguments=NoArguments,
        permission="leave:own",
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
        return tool.function(user, **validated.model_dump())
    except (DatabaseError, EmbeddingError) as exc:
        raise ToolError(str(exc)) from None
