import "server-only";
import { sql } from "drizzle-orm";
import type { DbExecutor } from "@/server/db/client";
import { pgCode } from "@/server/db/client";
import type { BusinessRoleName } from "@/server/db/schema";

export type EmployeeCheck = "active" | "inactive" | "unknown";

/**
 * Verifies the employee through the M1a security interface: osiris_web has no
 * access to public.employees, only to secure.set_identity() and secure views.
 * Must run inside a transaction (the identity is transaction-scoped).
 */
export async function checkEmployee(tx: DbExecutor, employeeId: number, role: BusinessRoleName): Promise<EmployeeCheck> {
  try {
    await tx.execute(sql`SELECT secure.set_identity(${employeeId}, ${role})`);
  } catch (err) {
    // 22023 = invalid_parameter_value, raised for unknown or terminated employees and invalid roles.
    if (pgCode(err) === "22023") return "unknown";
    throw err;
  }
  const result = await tx.execute<{ active: boolean }>(
    sql`SELECT (termination_date IS NULL AND status IN ('active', 'on_leave')) AS active
        FROM secure.employees WHERE employee_id = ${employeeId}`,
  );
  const row = result.rows[0];
  if (!row) return "unknown";
  return row.active ? "active" : "inactive";
}
