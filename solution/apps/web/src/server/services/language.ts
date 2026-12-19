import type { AnswerLanguage } from "@/types/contracts.generated";

export type LanguageContext = {
  explicit?: AnswerLanguage;
  stored?: AnswerLanguage;
  hint?: AnswerLanguage;
  conversation?: AnswerLanguage;
};

// Only match direct requests. A question about a policy in English is ambiguous.
const REQUEST_PREFIX = /^(?:(?:please|always|from now on|can you|could you|desormais|merci de|peux-tu|pouvez-vous|a partir de maintenant) )+/;
const EN_REQUEST = /^(?:(?:answer|reply|respond|speak|write)(?: me)?(?: (?:always|only))? in|switch to|use) (english|french)\b/;
const FR_REQUEST = /^(?:reponds?|repondez|repondre|reponse|parle|parlez|ecris|ecrivez)(?:[- ]moi)?(?: (?:toujours|uniquement))? en (anglais|francais)\b/;
const SHORT_REQUEST = /^(?:in |en |i prefer )?(english|french|anglais|francais)(?: (?:please|svp|s'il (?:te|vous) plait))?$/;

function instruction(text: string): AnswerLanguage {
  for (const part of text.split(/[.!?,;:\n]+/).reverse()) {
    const request = part.trim().replace(REQUEST_PREFIX, "");
    const target = EN_REQUEST.exec(request)?.[1] ?? FR_REQUEST.exec(request)?.[1] ?? SHORT_REQUEST.exec(request)?.[1];
    if (target) return target === "english" || target === "anglais" ? "en" : "fr";
  }
  return null;
}

/** Local cues are for gateway text only, never a measurement or a preference update. */
export function languageContext(message: unknown): LanguageContext {
  if (typeof message !== "string" || !message) return {};
  const text = message.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").replace(/[ \t]+/g, " ");
  const explicit = instruction(text);
  if (explicit) return { explicit };

  const en = /\b(what|which|who|where|why|when|how|can|could|does|is|are|my|the|please|show|tell|give|list|hello|thanks|salary|leave|and|i need|i want)\b/.test(text);
  const fr = /\b(quel(?:le)?s?|qui|quoi|quand|ou|pourquoi|comment|combien|est|sont|mon|ma|mes|le|la|les|des|du|je|affiche|montre|donne|bonjour|merci|salaire|conges?|et)\b/.test(text);
  return { hint: en === fr ? null : en ? "en" : "fr" };
}

export function selectLanguage(context: LanguageContext, detected?: AnswerLanguage): NonNullable<AnswerLanguage> {
  return context.explicit ?? context.stored ?? detected ?? context.hint ?? context.conversation ?? "fr";
}
