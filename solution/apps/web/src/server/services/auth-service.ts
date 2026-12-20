import "server-only";
import type { Database } from "@/server/db/client";
import type { BusinessRoleName, DemoPersonaId } from "@/server/db/schema";
import type { Logger } from "@/server/monitoring/logger";
import { DEMO_PERSONAS, findPersona, type DemoPersona } from "@/server/auth/personas";
import { hashSessionToken, newSessionToken, SESSION_TTL_SECONDS } from "@/server/auth/session-cookie";
import { checkEmployee, professionalProfile, type ProfessionalProfile } from "@/server/repositories/identity-repository";
import * as sessions from "@/server/repositories/session-repository";

export type AuthFailure = "invalid_persona" | "unauthenticated" | "forbidden_identity";

export class AuthError extends Error {
  constructor(readonly code: AuthFailure) {
    super(code);
    this.name = "AuthError";
  }
}

/** The only user data the browser API returns: public directory fields. */
export type SafeUser = {
  persona: DemoPersonaId;
  role: BusinessRoleName;
  employee_id: number;
  first_name: string;
  last_name: string;
  job_title: string | null;
  department: string | null;
  site: string | null;
};

function safeUser(p: DemoPersona, profile: ProfessionalProfile): SafeUser {
  return {
    persona: p.id,
    role: p.role,
    employee_id: p.employeeId,
    first_name: profile.firstName,
    last_name: profile.lastName,
    job_title: profile.jobTitle,
    department: profile.department,
    site: profile.site,
  };
}

/**
 * Demo persona authentication for the browser API. Identity always comes from
 * the server-side allowlist and is verified against the HRIS (active or on
 * leave) at login and on every session check. Unrelated to the jury endpoints.
 */
export function createAuthService(deps: { db: Database; logger: Logger; personas?: readonly DemoPersona[] }) {
  const { db, logger } = deps;
  const personas = deps.personas ?? DEMO_PERSONAS;

  /** Verified profile, or null when the employee is unknown, terminated or not in the directory. */
  async function verify(p: DemoPersona): Promise<SafeUser | null> {
    return db.transaction(async (tx) => {
      if ((await checkEmployee(tx, p.employeeId, p.role)) !== "active") return null;
      const profile = await professionalProfile(tx, p.employeeId);
      return profile ? safeUser(p, profile) : null;
    });
  }

  return {
    async listPersonas(): Promise<SafeUser[]> {
      const users = await Promise.all(personas.map(verify));
      users.forEach((u, i) => {
        if (!u) logger.warn("auth.persona_unavailable", { persona: personas[i]!.id });
      });
      return users.filter((u): u is SafeUser => u !== null);
    },

    /** Any login attempt first ends the caller's previous session, even if it then fails. */
    async login(personaId: unknown, previousToken: string | null): Promise<{ token: string; user: SafeUser; expiresAt: Date }> {
      if (previousToken) await sessions.revokeSession(db, hashSessionToken(previousToken));
      const persona = findPersona(personaId, personas);
      if (!persona) throw new AuthError("invalid_persona");
      const token = newSessionToken();
      return db.transaction(async (tx) => {
        if ((await checkEmployee(tx, persona.employeeId, persona.role)) !== "active") throw new AuthError("forbidden_identity");
        const profile = await professionalProfile(tx, persona.employeeId);
        if (!profile) throw new AuthError("forbidden_identity");
        const expiresAt = await sessions.createSession(tx, {
          tokenHash: hashSessionToken(token),
          employeeId: persona.employeeId,
          role: persona.role,
          persona: persona.id,
          ttlSeconds: SESSION_TTL_SECONDS,
        });
        return { token, user: safeUser(persona, profile), expiresAt };
      });
    },

    async currentUser(token: string | null): Promise<{ user: SafeUser; expiresAt: Date }> {
      if (!token) throw new AuthError("unauthenticated");
      const tokenHash = hashSessionToken(token);
      const session = await sessions.findActiveSession(db, tokenHash);
      // The session must still match the allowlist and the HRIS.
      const persona = session && personas.find((p) => p.id === session.persona && p.employeeId === session.employeeId && p.role === session.role);
      const user = persona ? await verify(persona) : null;
      if (!session || !user) {
        if (session) await sessions.revokeSession(db, tokenHash);
        throw new AuthError("unauthenticated");
      }
      return { user, expiresAt: session.expiresAt };
    },

    async logout(token: string | null): Promise<void> {
      if (token) await sessions.revokeSession(db, hashSessionToken(token));
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
