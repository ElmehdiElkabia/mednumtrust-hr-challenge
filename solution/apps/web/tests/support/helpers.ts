import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { createLogger, type LogLevel } from "@/server/monitoring/logger";
import type { HttpAiConfig } from "@/server/ai/client";

export const SOLUTION_DIR = path.resolve(import.meta.dirname, "../../../..");
export const CONTRACTS_DIR = path.join(SOLUTION_DIR, "contracts");
export const TEST_TOKEN = "test-internal-token-0123456789abcdef";
export const WORK_DOMAINS = ["mednumtrust.com"];

/** Logger that keeps parsed JSON lines in memory. */
export function memoryLogger(level: LogLevel = "debug") {
  const lines: Record<string, unknown>[] = [];
  const raw: string[] = [];
  const logger = createLogger({
    level,
    workEmailDomains: WORK_DOMAINS,
    write: (line) => {
      raw.push(line);
      lines.push(JSON.parse(line) as Record<string, unknown>);
    },
  });
  return { logger, lines, raw };
}

export type Example = { label: string; schema: string; valid: boolean; payload: Record<string, unknown> };

export function loadExample(name: string): Example {
  return JSON.parse(readFileSync(path.join(CONTRACTS_DIR, "examples", name), "utf8")) as Example;
}

export function examplePayload<T = Record<string, unknown>>(name: string): T {
  return structuredClone(loadExample(name).payload) as T;
}

export async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

export async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

export function aiConfig(baseUrl: string, overrides: Partial<HttpAiConfig> = {}): HttpAiConfig {
  return {
    baseUrl,
    token: TEST_TOKEN,
    mode: "mock",
    chatTimeoutMs: 2_000,
    feedbackTimeoutMs: 2_000,
    healthTimeoutMs: 1_000,
    modeCheckTtlMs: 30_000,
    ...overrides,
  };
}
