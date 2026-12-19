// Types for server.mjs (used by the apps/web TypeScript tests).
import type { Server } from "node:http";

export type StubOptions = {
  token?: string;
  contractsDir?: string;
  /** Delay used by the "#stub:timeout" scenario (default 55000 ms). */
  timeoutDelayMs?: number;
  /** Mode reported by /health and /ready (default "mock"). */
  reportedMode?: "mock" | "real";
  log?: (entry: Record<string, unknown>) => void;
};

export function createStubServer(options?: StubOptions): Server;
export function stubChat(body: Record<string, unknown>, examples: Record<string, unknown>, startedAt?: number): { scenario: string; payload: Record<string, unknown> };
export function stubLearn(body: Record<string, unknown>): { scenario: string; payload: Record<string, unknown> };
