import "server-only";
import type { OfficialUser } from "@/types/contracts.generated";
import type { BusinessRoleName, Channel } from "@/server/db/schema";

/**
 * Who is asking. Always established by the server, never from message text.
 *
 *   source = "official_sso": POST /chat and POST /feedback (jury contract).
 *            The simulated SSO identity is the `user` object of the request
 *            body; it is trusted only while OSIRIS_JURY_MODE=true.
 *   source = "session":      future browser API (milestone 05). Identity will
 *            come from a server-managed session cookie; the browser never
 *            sends an employee_id or role that the server trusts.
 */
export type Identity = {
  employeeId: number;
  role: BusinessRoleName;
  channel: Channel;
  source: "official_sso" | "session";
  /** true when the submitted role string was unknown and reduced to "employee". */
  roleDowngraded: boolean;
};

const ROLES: readonly BusinessRoleName[] = ["employee", "manager", "hr_admin"];

/**
 * Normalises the simulated SSO user. Known roles are matched case-insensitively;
 * any other role string gets the least privileged scope ("employee") instead of
 * a 4xx, as agreed in contract v0 (common.schema.json#/$defs/officialUser).
 * The employee itself is verified against the HRIS by the identity repository.
 */
export function officialIdentity(user: OfficialUser): Identity {
  const submitted = String(user.role).trim().toLowerCase();
  const known = (ROLES as readonly string[]).includes(submitted);
  return {
    employeeId: user.employee_id,
    role: known ? (submitted as BusinessRoleName) : "employee",
    channel: "official_api",
    source: "official_sso",
    roleDowngraded: !known,
  };
}

/** Privilege rank used to decide which history may be replayed to a caller. */
export const ROLE_RANK: Record<BusinessRoleName, number> = { employee: 1, manager: 2, hr_admin: 3 };

/** Roles whose earlier turns may be shown to `role` (same or less privileged). */
export function visibleHistoryRoles(role: BusinessRoleName): BusinessRoleName[] {
  return ROLES.filter((r) => ROLE_RANK[r] <= ROLE_RANK[role]);
}
