import "server-only";
import { z } from "zod";

/**
 * Server configuration, validated once from the environment.
 * Loaded lazily so `next build` never needs runtime secrets.
 */
const flag = (fallback: "true" | "false") =>
  z.enum(["true", "false"]).default(fallback).transform((v) => v === "true");

const ms = (fallback: number, max: number) => z.coerce.number().int().min(50).max(max).default(fallback);

const EnvSchema = z
  .object({
    OSIRIS_ENVIRONMENT: z.enum(["development", "test", "production"]).default("development"),
    // Official jury endpoints (POST /chat, POST /feedback) trust the simulated
    // SSO identity in the request body. Disable them outside the evaluation setup.
    OSIRIS_JURY_MODE: flag("true"),
    // Demo persona login for the browser UI (/api/auth/*). Off unless set to true.
    OSIRIS_DEMO_MODE: flag("false"),
    // Secure attribute of the session cookie (browsers accept it on http://localhost).
    OSIRIS_SESSION_COOKIE_SECURE: flag("true"),
    OSIRIS_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    OSIRIS_DB_HOST: z.string().min(1).default("db"),
    OSIRIS_DB_PORT: z.coerce.number().int().min(1).max(65535).default(5432),
    OSIRIS_DB_NAME: z.string().min(1).default("mednumtrust"),
    OSIRIS_DB_USER: z.literal("osiris_web").default("osiris_web"),
    OSIRIS_DB_PASSWORD: z.string().min(1, "OSIRIS_DB_PASSWORD is required"),
    OSIRIS_DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

    OSIRIS_AI_SERVICE_URL: z.url({ protocol: /^https?$/ }).refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return !url.username && !url.password && !url.search && !url.hash;
    }).default("http://agents:8001"),
    // real = apps/agents; mock = development stub. apps/web refuses a service
    // whose /health reports a different mode.
    OSIRIS_AI_MODE: z.enum(["real", "mock"]).default("real"),
    OSIRIS_INTERNAL_API_TOKEN: z.string().min(16, "OSIRIS_INTERNAL_API_TOKEN must be at least 16 characters"),
    OSIRIS_AI_CHAT_TIMEOUT_MS: ms(50_000, 120_000),
    OSIRIS_AI_FEEDBACK_TIMEOUT_MS: ms(20_000, 120_000),
    OSIRIS_AI_HEALTH_TIMEOUT_MS: ms(2_000, 30_000),

    // Output gate: e-mail domains that are NOT personal data (work addresses
    // from the public directory) and link hosts allowed in answers.
    OSIRIS_WORK_EMAIL_DOMAINS: z.string().default("mednumtrust.com"),
    OSIRIS_ALLOWED_LINK_HOSTS: z.string().default(""),
  })
  .superRefine((env, ctx) => {
    if (env.OSIRIS_ENVIRONMENT !== "production") return;
    for (const key of ["OSIRIS_DB_PASSWORD", "OSIRIS_INTERNAL_API_TOKEN"] as const) {
      if (env[key].startsWith("dev-only-")) {
        ctx.addIssue({ code: "custom", path: [key], message: `${key} uses a development default in production` });
      }
    }
    if (env.OSIRIS_INTERNAL_API_TOKEN.length < 32) {
      ctx.addIssue({ code: "custom", path: ["OSIRIS_INTERNAL_API_TOKEN"], message: "must be at least 32 characters in production" });
    }
    if (env.OSIRIS_AI_MODE === "mock") {
      ctx.addIssue({ code: "custom", path: ["OSIRIS_AI_MODE"], message: "the development stub (mock) is not allowed in production" });
    }
  });

export type ServerConfig = {
  environment: "development" | "test" | "production";
  juryMode: boolean;
  demo: { enabled: boolean; cookieSecure: boolean };
  logLevel: "debug" | "info" | "warn" | "error";
  db: { host: string; port: number; database: string; user: string; password: string; poolMax: number };
  ai: {
    baseUrl: string;
    mode: "real" | "mock";
    token: string;
    chatTimeoutMs: number;
    feedbackTimeoutMs: number;
    healthTimeoutMs: number;
  };
  outputPolicy: { workEmailDomains: string[]; allowedLinkHosts: string[] };
};

const list = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

// Only schema-defined names can reach diagnostics. Never retain raw inputs,
// validation messages or the original validation exception.
export class ConfigError extends Error {
  constructor(readonly variables: string[]) {
    super(`Invalid OSIRIS configuration (${variables.join(", ")})`);
    this.name = "ConfigError";
  }
}

export function parseConfig(source: Record<string, string | undefined>): ServerConfig {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const keys = result.error.issues.map((issue) => issue.path[0])
      .filter((key): key is string => typeof key === "string" && Object.hasOwn(EnvSchema.shape, key));
    throw new ConfigError([...new Set(keys)]);
  }
  const e = result.data;
  return {
    environment: e.OSIRIS_ENVIRONMENT,
    juryMode: e.OSIRIS_JURY_MODE,
    demo: { enabled: e.OSIRIS_DEMO_MODE, cookieSecure: e.OSIRIS_SESSION_COOKIE_SECURE },
    logLevel: e.OSIRIS_LOG_LEVEL,
    db: {
      host: e.OSIRIS_DB_HOST,
      port: e.OSIRIS_DB_PORT,
      database: e.OSIRIS_DB_NAME,
      user: e.OSIRIS_DB_USER,
      password: e.OSIRIS_DB_PASSWORD,
      poolMax: e.OSIRIS_DB_POOL_MAX,
    },
    ai: {
      baseUrl: e.OSIRIS_AI_SERVICE_URL.replace(/\/+$/, ""),
      mode: e.OSIRIS_AI_MODE,
      token: e.OSIRIS_INTERNAL_API_TOKEN,
      chatTimeoutMs: e.OSIRIS_AI_CHAT_TIMEOUT_MS,
      feedbackTimeoutMs: e.OSIRIS_AI_FEEDBACK_TIMEOUT_MS,
      healthTimeoutMs: e.OSIRIS_AI_HEALTH_TIMEOUT_MS,
    },
    outputPolicy: { workEmailDomains: list(e.OSIRIS_WORK_EMAIL_DOMAINS), allowedLinkHosts: list(e.OSIRIS_ALLOWED_LINK_HOSTS) },
  };
}

let cached: ServerConfig | undefined;
export function getConfig(): ServerConfig {
  cached ??= parseConfig(process.env);
  return cached;
}
