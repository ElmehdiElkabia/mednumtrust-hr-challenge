import type { BusinessRole, OfficialChatResponse, Source, SqlResult } from "@/types/contracts.generated";

export type Lang = "fr" | "en";

/** Catalog facts about a policy document (from the SharePoint manifest). */
export interface DocumentMeta {
  title: string;
  version: string;
  status: "in_force" | "archived";
  language: Lang;
  /** source_id of the document that replaces an archived one. */
  supersededBy?: string;
  /** Known passages by locator, so a cited snippet can be shown in its context. */
  passages?: Record<string, { heading: string; text: string }>;
}

/** Knowledge the assistant learned from a reviewed correction. Not in the official contract yet. */
export interface LearnedKnowledge {
  text: string;
  origin: "hr_correction" | "user_correction";
}

export type TurnStatus = "pending" | "answered" | "refused" | "clarification" | "unavailable";

/** Why no answer came back (the API error, in the interface's own words). */
export type TurnError = "unavailable" | "timeout" | "signed_out" | "rejected";

export interface AssistantTurn {
  id: string;
  question: string;
  /** The official answer shape; null while waiting or when no answer came back. */
  response: OfficialChatResponse | null;
  /** True while the question is with the assistant. */
  pending?: boolean;
  error?: TurnError;
  learned?: LearnedKnowledge;
  /** Questions offered after a refusal or a clarification request. */
  followUps?: string[];
}

export interface Persona {
  name: string;
  initials: string;
  role: BusinessRole;
  site: string;
}

export interface ConversationSummary {
  /** The conversation's session_id: the server keeps the conversation under it. */
  id: string;
  title: string;
  group: "today" | "week";
}

export interface AssistantData {
  persona: Persona;
  conversations: ConversationSummary[];
  activeConversationId: string;
  turnsByConversation: Record<string, AssistantTurn[]>;
  documents: Record<string, DocumentMeta>;
  /** Human labels for retrieval chunk ids. */
  chunkLabels: Record<string, string>;
}

/** One numbered line of a provenance label. Markers [n] in the answer point at entry n. */
export type ProvenanceEntry =
  | { key: string; n: number; kind: "document"; source: Source; meta: DocumentMeta | undefined }
  | { key: string; n: number; kind: "sql"; sql: string; result: SqlResult | null };

/** A retrieved document that was not used because a newer version is in force. */
export interface SetAsideDocument {
  sourceId: string;
  meta: DocumentMeta;
  replacedBy: DocumentMeta | undefined;
}

export interface Selection {
  turnId: string;
  entryKey: string;
}
