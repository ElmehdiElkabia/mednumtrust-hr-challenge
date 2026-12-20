import { describe, expect, it } from "vitest";
import type { AgentsChatResponse, OfficialChatResponse } from "@/types/contracts.generated";
import { validate } from "@/server/contracts/validators";
import { fromAgentTelemetry } from "@/server/monitoring/telemetry";
import { applyOutputPolicy } from "@/server/security/output-policy";
import { languageContext, selectLanguage } from "@/server/services/language";
import { examplePayload } from "../support/helpers";

describe("gateway language selection", () => {
  it.each([
    ["Réponds-moi en anglais, quel est mon solde ?", "en"],
    ["Quand puis-je partir ? In English, please.", "en"],
    ["Please answer in French this time.", "fr"],
    ["En français s’il vous plaît", "fr"],
    ["Can you reply in English?", "en"],
    ["Please always respond in English.", "en"],
    ["Please use French for this answer.", "fr"],
    ["Réponse en anglais, s’il vous plaît.", "en"],
    ["Answer in English. Répondez en français.", "fr"],
  ] as const)("prioritizes the current instruction in %s", (message, target) => {
    const other = target === "en" ? "fr" : "en";
    expect(selectLanguage({ ...languageContext(message), stored: other }, other)).toBe(target);
  });

  it.each(["Is the policy in English?", "Do not respond in French.", "Translate 'answer in French' for me."])(
    "ignores language mentions in %s", (text) => {
      expect(languageContext(text).explicit).toBeUndefined();
    },
  );

  it("uses stored preference, AI detection, local cues, conversation, then French", () => {
    const context = { ...languageContext("What is my balance?"), conversation: "fr" as const };
    expect(selectLanguage({ ...context, stored: "en" }, "fr")).toBe("en");
    expect(selectLanguage(context, "fr")).toBe("fr");
    expect(selectLanguage(context, null)).toBe("en");
    expect(selectLanguage({ ...languageContext("2026?"), conversation: "en" })).toBe("en");
    expect(selectLanguage(languageContext(undefined))).toBe("fr");
  });

  it("preserves specific AI clarifications", () => {
    const r = examplePayload<OfficialChatResponse>("official-chat-response-clarification.json");
    const gated = applyOutputPolicy(r, { language: "en", workEmailDomains: [], allowedLinkHosts: [] });
    expect(gated.response.answer).toBe(r.answer);
  });
});

describe("language telemetry", () => {
  it.each(["fr", "en", null, undefined] as const)("preserves a validated %s or SQL NULL", (language) => {
    const wire = examplePayload<AgentsChatResponse>("internal-agents-chat-response.json");
    if (language === undefined) delete wire.telemetry.detected_language;
    else wire.telemetry.detected_language = language;
    const parsed = validate.agentsChatResponse(wire);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(fromAgentTelemetry(parsed.value.telemetry, [], "real").detectedLanguage).toBe(language ?? null);
    expect(parsed.value.response).not.toHaveProperty("detected_language");
  });

  it("rejects unsupported detections", () => {
    const wire = examplePayload<AgentsChatResponse>("internal-agents-chat-response.json");
    expect(validate.agentsChatResponse({ ...wire, telemetry: { ...wire.telemetry, detected_language: "de" } }).ok).toBe(false);
  });
});
