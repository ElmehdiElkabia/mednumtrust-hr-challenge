"use server";

import { requireWorkspaceSession } from "@/server/auth/workspace-session";
import { getAppContext } from "@/server/context";
import { employeeSalary } from "@/server/services/employee-overview";

// There is no client-supplied target. Revalidate the session on every reveal.
export async function revealSalary() {
  const session = await requireWorkspaceSession();
  if (!session || session.user.role === "hr_admin") return null;
  try {
    return await employeeSalary(getAppContext().db, session.user);
  } catch {
    return null;
  }
}
