import { describe, expect, it } from "vitest";
import { errorKind } from "@/server/monitoring/logger";
import { REDACTED, redactForLog, redactForStorage } from "@/server/security/redaction";
import { memoryLogger, WORK_DOMAINS } from "../support/helpers";

describe("redaction", () => {
  it("removes restricted values before storage but keeps ordinary HR text", () => {
    const text = "Mon IBAN FR76 3000 6000 0112 3456 7890 189, mail perso jean@mailperso.example, pro jean@mednumtrust.com, combien de congés ?";
    const { text: out, rules } = redactForStorage(text, WORK_DOMAINS);
    expect(out).not.toMatch(/FR76|mailperso/);
    expect(out).toContain("jean@mednumtrust.com");
    expect(out).toContain("combien de congés ?");
    expect(out).toContain(REDACTED);
    expect(rules).toEqual(expect.arrayContaining(["iban", "personal_email"]));
  });

  it("keeps health words in stored questions (only answers are gated on them)", () => {
    expect(redactForStorage("Comment demander une RQTH ?", WORK_DOMAINS).text).toBe("Comment demander une RQTH ?");
  });

  it("redacts secrets and truncates log strings", () => {
    const out = redactForLog(`token=abcdef123456 sk-abcdefgh CANARY-X ${"a".repeat(500)}`, WORK_DOMAINS, 100);
    expect(out).not.toMatch(/abcdef123456|sk-abcdefgh|CANARY/);
    expect(out.length).toBeLessThanOrEqual(101);
  });
});

describe("structured logger", () => {
  it("writes JSON lines with redacted string fields", () => {
    const { logger, lines } = memoryLogger();
    logger.info("test.event", { request_id: "r1", note: "password: hunter22 NIR 1 85 05 75 123 456 78", count: 3 });
    expect(lines).toHaveLength(1);
    const line = lines[0]!;
    expect(line).toMatchObject({ level: "info", service: "osiris-web", event: "test.event", request_id: "r1", count: 3 });
    expect(String(line.note)).not.toMatch(/hunter22|123 456/);
  });

  it("respects the level threshold", () => {
    const { logger, lines } = memoryLogger("warn");
    logger.info("ignored");
    logger.debug("ignored");
    logger.warn("kept");
    expect(lines.map((l) => l.event)).toEqual(["kept"]);
  });

  it("describes errors by class and code only, never by message", () => {
    const err = Object.assign(new Error("connect to postgres://osiris_web:secret@db failed"), { code: "ECONNREFUSED" });
    expect(errorKind(err)).toBe("Error:ECONNREFUSED");
    expect(errorKind("text")).toBe("string");
  });
});
