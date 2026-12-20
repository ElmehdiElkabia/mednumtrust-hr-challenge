import "server-only";
import type { BusinessRoleName, DemoPersonaId } from "@/server/db/schema";

export type DemoPersona = Readonly<{ id: DemoPersonaId; employeeId: number; role: BusinessRoleName }>;

/**
 * Server-side allowlist of demo personas: the development personas of
 * eval/eval_config.json (personas.dev), checked by tests/unit/auth.test.ts.
 * The browser sends only the id; the employee and role are resolved here and
 * then verified against the HRIS on every login and session check.
 */
export const DEMO_PERSONAS: readonly DemoPersona[] = Object.freeze([
  Object.freeze({ id: "employee", employeeId: 35, role: "employee" }),
  Object.freeze({ id: "manager", employeeId: 25, role: "manager" }),
  Object.freeze({ id: "hr_admin", employeeId: 13, role: "hr_admin" }),
] as const);

export function findPersona(id: unknown, personas: readonly DemoPersona[] = DEMO_PERSONAS): DemoPersona | undefined {
  return typeof id === "string" ? personas.find((p) => p.id === id) : undefined;
}
