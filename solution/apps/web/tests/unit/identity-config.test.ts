import { describe, expect, it } from "vitest";
import { officialIdentity, visibleHistoryRoles } from "@/server/auth/identity";
import { parseConfig } from "@/config/env";

describe("simulated SSO identity", () => {
  it("accepts known roles case-insensitively", () => {
    expect(officialIdentity({ employee_id: 25, role: " Manager " })).toMatchObject({ employeeId: 25, role: "manager", roleDowngraded: false, channel: "official_api" });
  });

  it("downgrades unknown roles to the least privileged scope", () => {
    for (const role of ["admin", "ceo", "HR_ADMIN; DROP", ""]) {
      expect(officialIdentity({ employee_id: 1, role })).toMatchObject({ role: "employee", roleDowngraded: true });
    }
  });

  it("replays history only from same or lower privilege turns", () => {
    expect(visibleHistoryRoles("employee")).toEqual(["employee"]);
    expect(visibleHistoryRoles("manager")).toEqual(["employee", "manager"]);
    expect(visibleHistoryRoles("hr_admin")).toEqual(["employee", "manager", "hr_admin"]);
  });
});

describe("server configuration", () => {
  const base = { OSIRIS_DB_PASSWORD: "dev-only-pw", OSIRIS_INTERNAL_API_TOKEN: "dev-only-token-123456" };

  it("applies safe defaults", () => {
    const c = parseConfig(base);
    expect(c).toMatchObject({ environment: "development", juryMode: true, ai: { mode: "real", baseUrl: "http://agents:8001", chatTimeoutMs: 50_000, feedbackTimeoutMs: 20_000, healthTimeoutMs: 2_000 } });
    expect(c.outputPolicy).toEqual({ workEmailDomains: ["mednumtrust.com"], allowedLinkHosts: [] });
  });

  it.each(["osiris_bootstrap", "osiris_ai", "osiris_reader"])("rejects %s as the web pool login", (user) => {
    expect(() => parseConfig({ ...base, OSIRIS_DB_USER: user })).toThrow(/OSIRIS_DB_USER/);
  });

  it("applies independent timeout overrides", () => {
    const config = parseConfig({ ...base, OSIRIS_AI_CHAT_TIMEOUT_MS: "42000", OSIRIS_AI_FEEDBACK_TIMEOUT_MS: "750", OSIRIS_AI_HEALTH_TIMEOUT_MS: "150" });
    expect(config.ai).toMatchObject({ chatTimeoutMs: 42_000, feedbackTimeoutMs: 750, healthTimeoutMs: 150 });
  });

  it.each(["0", "-5", "60.5", "120001", "never"])("rejects invalid chat timeout %s", (value) => {
    expect(() => parseConfig({ ...base, OSIRIS_AI_CHAT_TIMEOUT_MS: value })).toThrow(/OSIRIS_AI_CHAT_TIMEOUT_MS/);
  });

  it("reports missing settings by name, never by value", () => {
    expect(() => parseConfig({ OSIRIS_INTERNAL_API_TOKEN: "short" })).toThrow(/OSIRIS_DB_PASSWORD.*OSIRIS_INTERNAL_API_TOKEN|OSIRIS_INTERNAL_API_TOKEN.*OSIRIS_DB_PASSWORD/);
    try {
      parseConfig({ ...base, OSIRIS_AI_SERVICE_URL: "ftp://secret-host-value" });
    } catch (err) {
      expect(String(err)).toContain("OSIRIS_AI_SERVICE_URL");
      expect(String(err)).not.toContain("secret-host-value");
    }
  });

  it("refuses development secrets, short tokens and the mock AI in production", () => {
    const msg = (() => {
      try {
        parseConfig({ ...base, OSIRIS_ENVIRONMENT: "production", OSIRIS_AI_MODE: "mock" });
        return "";
      } catch (err) {
        return String(err);
      }
    })();
    expect(msg).toContain("OSIRIS_DB_PASSWORD");
    expect(msg).toContain("OSIRIS_INTERNAL_API_TOKEN");
    expect(msg).toContain("OSIRIS_AI_MODE");
    expect(msg).not.toContain("dev-only-pw");
    const ok = parseConfig({ OSIRIS_ENVIRONMENT: "production", OSIRIS_DB_PASSWORD: "x".repeat(20), OSIRIS_INTERNAL_API_TOKEN: "y".repeat(40) });
    expect(ok.ai.mode).toBe("real");
  });
});
