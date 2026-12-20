"""Identity of the person asking a question."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Role = Literal["employee", "manager", "hr_admin"]


class UserContext(BaseModel):
    """Who is asking.

    It comes from the backend (SSO), never from the user's message or from the model.
    """
    model_config = ConfigDict(frozen=True)

    employee_id: int = Field(gt=0)
    role: Role
