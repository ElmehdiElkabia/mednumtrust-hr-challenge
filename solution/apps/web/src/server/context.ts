import "server-only";
import { ConfigError, getConfig, type ServerConfig } from "@/config/env";
import { HttpAiService, type AiService } from "@/server/ai/client";
import { createDatabase, type Database } from "@/server/db/client";
import { createAssistantHandlers, type AssistantHandlers } from "@/server/http/assistant-handlers";
import { createAuthHandlers, type AuthHandlers } from "@/server/http/auth-handlers";
import { createLogger, type Logger } from "@/server/monitoring/logger";
import { createAuthService } from "@/server/services/auth-service";
import { createChatService } from "@/server/services/chat-service";
import { createFeedbackService } from "@/server/services/feedback-service";

export type AppContext = {
  config: ServerConfig;
  logger: Logger;
  db: Database;
  ai: AiService;
  chat: ReturnType<typeof createChatService>;
  feedback: ReturnType<typeof createFeedbackService>;
  /** Browser demo authentication (/api/auth/*); never used by the jury endpoints. */
  authHandlers: AuthHandlers;
  /** Browser assistant (/api/assistant/*): session identity; never used by the jury endpoints. */
  assistantHandlers: AssistantHandlers;
};

// One context per server process (survives Next.js dev hot reloads).
const globalForContext = globalThis as unknown as { __osirisContext?: AppContext };

export function getAppContext(): AppContext {
  if (globalForContext.__osirisContext) return globalForContext.__osirisContext;
  let config: ServerConfig;
  try {
    config = getConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(JSON.stringify({ level: "error", event: "config.invalid", variables: err.variables }) + "\n");
    }
    throw err;
  }
  const logger = createLogger({ level: config.logLevel, workEmailDomains: config.outputPolicy.workEmailDomains });
  const { db } = createDatabase(config.db, logger);
  const ai = new HttpAiService(config.ai, logger);
  const chat = createChatService({ db, ai, logger, chatTimeoutMs: config.ai.chatTimeoutMs, outputPolicy: config.outputPolicy });
  const feedback = createFeedbackService({ db, ai, logger, outputPolicy: config.outputPolicy });
  const auth = createAuthService({ db, logger });
  const context: AppContext = {
    config,
    logger,
    db,
    ai,
    chat,
    feedback,
    authHandlers: createAuthHandlers({ demoMode: config.demo.enabled, cookieSecure: config.demo.cookieSecure, auth, logger }),
    assistantHandlers: createAssistantHandlers({ demoMode: config.demo.enabled, auth, chat, feedback, logger }),
  };
  logger.info("app.started", { environment: config.environment, ai_mode: config.ai.mode, jury_mode: config.juryMode, demo_mode: config.demo.enabled });
  globalForContext.__osirisContext = context;
  return context;
}
