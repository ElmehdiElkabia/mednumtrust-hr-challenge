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

export type ProfessionalProfile = {
  firstName: string;
  lastName: string;
  jobTitle: string | null;
  department: string | null;
  site: string | null;
};

/**
 * Public directory profile (no personal employment attributes), read through
 * the secure views with the identity set by checkEmployee() in the same transaction.
 */
export async function professionalProfile(tx: DbExecutor, employeeId: number): Promise<ProfessionalProfile | null> {
  const result = await tx.execute<{ first_name: string; last_name: string; job_title: string | null; department: string | null; site: string | null }>(
    sql`SELECT d.first_name, d.last_name, p.title AS job_title, dep.name AS department, s.name AS site
        FROM secure.employee_directory d
        LEFT JOIN secure.job_positions p ON p.position_id = d.position_id
        LEFT JOIN secure.departments dep ON dep.department_id = d.department_id
        LEFT JOIN secure.sites s ON s.site_id = d.site_id
        WHERE d.employee_id = ${employeeId}`,
  );
  const row = result.rows[0];
  return row
    ? { firstName: row.first_name, lastName: row.last_name, jobTitle: row.job_title, department: row.department, site: row.site }
    : null;
}
