import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { logout } from "@/components/auth/auth-client";
import { localHref, navigation } from "@/components/workspace/navigation";
import { SESSION_COOKIE } from "@/server/auth/session-cookie";
import { requireWorkspaceSession } from "@/server/auth/workspace-session";
import { AuthError } from "@/server/services/auth-service";

const { currentUser, cookie } = vi.hoisted(() => ({ currentUser: vi.fn(), cookie: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: cookie }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error("redirect " + path);
  },
}));
vi.mock("@/server/context", () => ({ getAppContext: () => ({}) }));
vi.mock("@/server/services/auth-service", async (original) => ({
  ...(await original<typeof import("@/server/services/auth-service")>()),
  createAuthService: () => ({ currentUser }),
}));

describe("protected workspace", () => {
  beforeEach(() => {
    vi.stubEnv("OSIRIS_DEMO_MODE", "true");
    cookie.mockReturnValue({ value: "token" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("rejects requests without a session before consulting the database", async () => {
    cookie.mockReturnValue(undefined);
    await expect(requireWorkspaceSession()).rejects.toThrow("redirect /login");
    expect(currentUser).not.toHaveBeenCalled();
  });

  it("keeps a cookie inert outside demo mode", async () => {
    vi.stubEnv("OSIRIS_DEMO_MODE", "false");
    await expect(requireWorkspaceSession()).rejects.toThrow("redirect /login");
    expect(currentUser).not.toHaveBeenCalled();
  });

  it("uses only the server-validated identity", async () => {
    const session = { user: { role: "manager", employee_id: 25 }, expiresAt: new Date() };
    currentUser.mockResolvedValue(session);
    expect(await requireWorkspaceSession()).toBe(session);
    expect(cookie).toHaveBeenCalledWith(SESSION_COOKIE);
    expect(currentUser).toHaveBeenCalledWith("token");
  });

  it("redirects invalid or revoked sessions", async () => {
    currentUser.mockRejectedValue(new AuthError("unauthenticated"));
    await expect(requireWorkspaceSession()).rejects.toThrow("redirect /login");
  });

  it("fails closed without returning database details or a sample user", async () => {
    currentUser.mockRejectedValue(new Error("database unavailable"));
    expect(await requireWorkspaceSession()).toBeNull();
  });
});

describe("workspace navigation", () => {
  it.each([
    ["employee", "Mon dossier", "My information"],
    ["manager", "Mon équipe", "Team management"],
    ["hr_admin", "Organisation", "Organization"],
  ] as const)("shows the %s section and only implemented destinations", (role, fr, en) => {
    expect(navigation(role, "fr").title).toBe(fr);
    const nav = navigation(role, "en");
    expect(nav.title).toBe(en);
    expect([...nav.common, ...nav.items].map((item) => localHref(item.href, "en"))).toEqual([
      "/overview?lang=en",
      "/assistant?lang=en",
      ...(role === "manager"
        ? [
            "/personal?lang=en",
            "/overview?panel=team&lang=en",
            "/overview?panel=availability&lang=en",
            "/overview?panel=courses&lang=en",
          ]
        : []),
      ...(role === "hr_admin"
        ? ["workforce", "departments", "sites", "analytics"].map((panel) => "/overview?panel=" + panel + "&lang=en")
        : []),
      ...(role === "employee"
        ? ["leave", "training", "pay"].map((panel) => "/overview?panel=" + panel + "&lang=en")
        : []),
    ]);
  });

  it("revokes the current server session by same-origin POST", async () => {
    const send = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await logout(send)).toBe(true);
    expect(send).toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.objectContaining({
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      }),
    );
  });

  it("does not report a successful logout during an outage", async () => {
    expect(await logout(async () => new Response(null, { status: 503 }))).toBe(false);
    expect(
      await logout(async () => {
        throw new Error("offline");
      }),
    ).toBe(false);
  });
});
