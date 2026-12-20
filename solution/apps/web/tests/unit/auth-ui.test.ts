import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { currentUser, demoLogin, fetchPersonas } from "@/components/auth/auth-client";
import { AUTH_COPY } from "@/components/auth/copy";
import {
  initialsOf,
  normalizeEmployeeCode,
  parseDomains,
  validateEmail,
  validateEmployeeCode,
  validateName,
  validatePassword,
} from "@/components/auth/validation";

const lucas = {
  persona: "employee",
  role: "employee",
  employee_id: 35,
  first_name: "Lucas",
  last_name: "Fournier",
  job_title: "Développeur",
  department: "Ingénierie",
  site: "Paris",
};

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fetch double that records calls and replies with a fixed response. */
function fakeFetch(reply: Response | Error) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const impl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (reply instanceof Error) throw reply;
    return reply.clone();
  }) as typeof fetch;
  return { impl, calls };
}

describe("auth form validation", () => {
  const domains = parseDomains(undefined);

  it("defaults the work domain and parses a configured list", () => {
    expect(domains).toEqual(["mednumtrust.com"]);
    expect(parseDomains(" MedNumTrust.com, mnt.fr ,")).toEqual(["mednumtrust.com", "mnt.fr"]);
  });

  it("asks for a complete work email", () => {
    expect(validateEmail("", domains)).toEqual({ kind: "required" });
    expect(validateEmail("lucas.fournier", domains)).toEqual({ kind: "emailFormat" });
    expect(validateEmail("lucas@gmail.com", domains)).toEqual({ kind: "emailDomain" });
    expect(validateEmail("lucas@evil-mednumtrust.com", domains)).toEqual({ kind: "emailDomain" });
    expect(validateEmail(" Lucas.Fournier@MedNumTrust.com ", domains)).toBeNull();
  });

  it("requires a password and names within limits", () => {
    expect(validatePassword("")).toEqual({ kind: "required" });
    expect(validatePassword(" ")).toBeNull();
    expect(validateName("   ")).toEqual({ kind: "required" });
    expect(validateName("x".repeat(81))).toEqual({ kind: "nameLength" });
    expect(validateName("Ben Ali")).toBeNull();
  });

  it("accepts HRIS employee codes only (MNT-0000)", () => {
    expect(normalizeEmployeeCode(" mnt-0042 ")).toBe("MNT-0042");
    expect(validateEmployeeCode(" mnt-0042 ")).toBeNull();
    expect(validateEmployeeCode("")).toEqual({ kind: "required" });
    expect(validateEmployeeCode("MNT-42")).toEqual({ kind: "codeFormat" });
    expect(validateEmployeeCode("EMP-0042")).toEqual({ kind: "codeFormat" });
    expect(validateEmployeeCode("MNT-00421")).toEqual({ kind: "codeFormat" });
  });

  it("builds avatar initials", () => {
    expect(initialsOf("lucas", " Fournier")).toBe("LF");
  });
});

describe("auth API client", () => {
  it("lists only well-formed personas from the server", async () => {
    const { impl, calls } = fakeFetch(json(200, { personas: [lucas, { ...lucas, persona: "x", role: "superuser" }, { nope: true }] }));
    expect(await fetchPersonas(impl)).toEqual({ kind: "ok", personas: [lucas] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/auth/personas");
    expect(calls[0]!.init?.method ?? "GET").toBe("GET");
  });

  it("tells disabled demo mode apart from an outage", async () => {
    expect(await fetchPersonas(fakeFetch(json(404, { error: { code: "not_found" } })).impl)).toEqual({ kind: "disabled" });
    expect(await fetchPersonas(fakeFetch(json(503, { error: { code: "database_unavailable" } })).impl)).toEqual({ kind: "unavailable" });
    expect(await fetchPersonas(fakeFetch(json(200, { personas: "bad" })).impl)).toEqual({ kind: "unavailable" });
    expect(await fetchPersonas(fakeFetch(new TypeError("offline")).impl)).toEqual({ kind: "unavailable" });
  });

  it("signs in by sending the persona id and nothing else", async () => {
    const { impl, calls } = fakeFetch(json(200, { user: { ...lucas, persona: "manager", role: "manager" }, expires_at: "2026-12-20T12:00:00.000Z" }));
    const result = await demoLogin("manager", impl);
    expect(result).toEqual({ kind: "ok", user: { ...lucas, persona: "manager", role: "manager" } });
    const init = calls[0]!.init!;
    expect(calls[0]!.url).toBe("/api/auth/demo-login");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ persona: "manager" });
    expect(init.credentials).toBe("same-origin");
  });

  it("maps server refusals to known codes and never reports success on failure", async () => {
    expect(await demoLogin("hr_admin", fakeFetch(json(403, { error: { code: "forbidden_identity" } })).impl)).toEqual({ kind: "error", code: "forbidden_identity" });
    expect(await demoLogin("hr_admin", fakeFetch(json(400, { error: { code: "something_new" } })).impl)).toEqual({ kind: "error", code: "unknown" });
    expect(await demoLogin("hr_admin", fakeFetch(new Response("oops", { status: 500 })).impl)).toEqual({ kind: "error", code: "unknown" });
    expect(await demoLogin("hr_admin", fakeFetch(new TypeError("offline")).impl)).toEqual({ kind: "error", code: "unknown" });
    // A 200 without a valid user is not a sign-in.
    expect(await demoLogin("hr_admin", fakeFetch(json(200, { user: { persona: "hr_admin" } })).impl)).toEqual({ kind: "error", code: "unknown" });
  });

  it("reads the current session, or none", async () => {
    expect(await currentUser(fakeFetch(json(200, { user: lucas, expires_at: "x" })).impl)).toEqual(lucas);
    expect(await currentUser(fakeFetch(json(401, { error: { code: "unauthenticated" } })).impl)).toBeNull();
    expect(await currentUser(fakeFetch(new TypeError("offline")).impl)).toBeNull();
  });
});

describe("auth copy", () => {
  /** Every string in a dictionary, with functions called on sample arguments. */
  function strings(value: unknown): string[] {
    if (typeof value === "string") return [value];
    if (typeof value === "function") return strings((value as (...a: string[]) => unknown)("Lucas Fournier", "Employé"));
    if (Array.isArray(value)) return value.flatMap(strings);
    if (value && typeof value === "object") return Object.values(value).flatMap(strings);
    return [];
  }

  it("keeps French punctuation attached (no breakable space before ? or :)", () => {
    const offenders = strings(AUTH_COPY.fr).filter((s) => / [?:]/.test(s));
    expect(offenders).toEqual([]);
  });

  it("has the same shape in French and English", () => {
    const shape = (o: object): string[] => Object.keys(o).sort();
    expect(shape(AUTH_COPY.en)).toEqual(shape(AUTH_COPY.fr));
    expect(AUTH_COPY.en.rules).toHaveLength(AUTH_COPY.fr.rules.length);
  });
});

describe("access request screen", () => {
  // No registration backend exists: the screen must not send submitted data anywhere.
  const source = readFileSync(path.resolve(import.meta.dirname, "../../src/components/auth/register-screen.tsx"), "utf8");

  it("makes no network request and offers no role choice", () => {
    expect(source).not.toMatch(/\bfetch\(|\/api\/|XMLHttpRequest|sendBeacon/);
    expect(source).not.toMatch(/<select|type="radio"|t\.roles|setRole|name="role"|DemoRole/);
  });
});
