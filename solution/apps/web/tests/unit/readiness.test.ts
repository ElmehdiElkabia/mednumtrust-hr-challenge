import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as health } from "@/app/api/health/route";
import { GET as ready } from "@/app/api/ready/route";
import { POST as chat } from "@/app/chat/route";
import { checkReadiness } from "@/server/services/readiness-service";
import type { Database } from "@/server/db/client";
import type { AiService } from "@/server/ai/client";
import { memoryLogger } from "../support/helpers";

function dependencies() {
  const execute = vi.fn().mockResolvedValue({ rows: [{ ok: true }] });
  const probe = vi.fn<AiService["health"]>().mockResolvedValue({ status: "ok", mode: "real", service: "ai", contract_version: "0" });
  return {
    execute,
    probe,
    db: { execute } as unknown as Database,
    ai: { mode: "real", health: probe, chat: vi.fn(), learnFromFeedback: vi.fn() } satisfies AiService,
    logger: memoryLogger().logger,
  };
}

describe("liveness and readiness", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("stays live on invalid configuration and exposes only variable names in diagnostics", async () => {
    vi.stubEnv("OSIRIS_AI_SERVICE_URL", "http://user:private-host-token@host");
    vi.stubEnv("OSIRIS_INTERNAL_API_TOKEN", "private-value");
    vi.stubEnv("OSIRIS_DB_PASSWORD", "private-password");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(health().status).toBe(200);
    expect(stderr).not.toHaveBeenCalled();
    const r = await ready(new Request("http://localhost/api/ready"));
    expect(r.status).toBe(503);
    const result = await r.json();
    expect(result).toMatchObject({
      status: "not_ready",
      checks: { configuration: "fail", database: "skipped", ai_service: "skipped",
        invalid_variables: expect.arrayContaining(["OSIRIS_AI_SERVICE_URL", "OSIRIS_INTERNAL_API_TOKEN"]) },
    });
    const response = await chat(new Request("http://localhost/chat", { method: "POST" }));
    expect(response.status).toBe(500);
    const official = await response.text();
    expect(official).not.toContain("OSIRIS_");
    expect(JSON.stringify(stderr.mock.calls)).toContain("OSIRIS_INTERNAL_API_TOKEN");
    expect(JSON.stringify([result, official, stderr.mock.calls])).not.toContain("private-");
  });

  it("distinguishes an unreachable database from missing migrations", async () => {
    const deps = dependencies();
    deps.execute.mockRejectedValueOnce(new Error("sensitive database URL"));
    expect(await checkReadiness(deps)).toMatchObject({ status: "not_ready", checks: { database: "fail", ai_service: "ok" } });
    deps.execute.mockResolvedValueOnce({ rows: [{ ok: false }] });
    expect(await checkReadiness(deps)).toMatchObject({ checks: { database: "schema_outdated", ai_service: "ok" } });
  });

  it("bounds stalled probes and keeps completed results", async () => {
    const timer = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
    const deps = dependencies();
    deps.execute.mockReturnValue(new Promise(() => {}));
    const pending = checkReadiness(deps);
    timer.abort();
    expect(await pending).toMatchObject({ status: "not_ready", checks: { database: "fail", ai_service: "ok" } });
    expect(deps.probe.mock.calls[0]![1].signal?.aborted).toBe(true);
  });

  it("propagates caller cancellation to AI readiness", async () => {
    const caller = new AbortController();
    const deps = dependencies();
    deps.probe.mockReturnValue(new Promise(() => {}));
    const pending = checkReadiness(deps, caller.signal);
    caller.abort();
    expect(await pending).toMatchObject({ status: "not_ready", checks: { database: "ok", ai_service: "fail" } });
    expect(deps.probe.mock.calls[0]![1].signal?.aborted).toBe(true);
  });
});
