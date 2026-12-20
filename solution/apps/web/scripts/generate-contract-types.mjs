#!/usr/bin/env node
// Generates src/types/contracts.generated.ts from the shared JSON Schemas in
// solution/contracts/schemas (the single source of truth).
//
//   npm run contracts:types    # regenerate
//   npm run contracts:check    # fail if the committed file is out of date
//
// Types are for compile-time convenience only. Runtime validation always uses
// the JSON Schemas themselves (src/server/contracts/validators.ts), including
// the conditional rules (if/then) that TypeScript cannot express and that are
// therefore stripped here.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { compile } from "json-schema-to-typescript";

const here = import.meta.dirname;
const schemasDir = path.resolve(here, "../../../contracts/schemas");
const outFile = path.resolve(here, "../src/types/contracts.generated.ts");

// file (relative to schemasDir) -> exported type name
const DOCUMENTS = {
  "official/chat-request.schema.json": "OfficialChatRequest",
  "official/chat-response.schema.json": "OfficialChatResponse",
  "official/feedback-request.schema.json": "OfficialFeedbackRequest",
  "official/feedback-response.schema.json": "OfficialFeedbackResponse",
  "official/error-response.schema.json": "OfficialErrorResponse",
  "internal/agents-chat-request.schema.json": "AgentsChatRequest",
  "internal/agents-chat-response.schema.json": "AgentsChatResponse",
  "internal/feedback-process-request.schema.json": "FeedbackProcessRequest",
  "internal/feedback-process-response.schema.json": "FeedbackProcessResponse",
  "internal/error.schema.json": "InternalError",
  "internal/service-health.schema.json": "ServiceHealth",
};
const COMMON = "common.schema.json";
const pascal = (s) => s.replace(/(^|[_-])([a-z])/g, (_, __, c) => c.toUpperCase());

function rewrite(node, fromFile) {
  if (Array.isArray(node)) return node.map((n) => rewrite(n, fromFile));
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (["$schema", "$id", "if", "then", "else"].includes(key)) continue;
    if (key === "allOf") continue; // only conditional (if/then) rules in v0
    if (key === "$ref") {
      const [file, pointer = ""] = String(value).split("#");
      const target = file ? path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), file)) : fromFile;
      if (target === COMMON && pointer.startsWith("/$defs/")) out.$ref = `#/$defs/${pascal(pointer.slice(7))}`;
      else if (DOCUMENTS[target] && pointer === "") out.$ref = `#/$defs/${DOCUMENTS[target]}`;
      else throw new Error(`unsupported $ref ${value} in ${fromFile}`);
      continue;
    }
    out[key] = rewrite(value, fromFile);
  }
  return out;
}

async function bundle() {
  const defs = {};
  const common = JSON.parse(await readFile(path.join(schemasDir, COMMON), "utf8"));
  for (const [name, def] of Object.entries(common.$defs)) defs[pascal(name)] = { ...rewrite(def, COMMON), title: pascal(name) };
  for (const [file, typeName] of Object.entries(DOCUMENTS)) {
    const doc = JSON.parse(await readFile(path.join(schemasDir, file), "utf8"));
    defs[typeName] = { ...rewrite(doc, file), title: typeName };
  }
  return { title: "OsirisContractsV0", type: "object", additionalProperties: false, properties: {}, $defs: defs };
}

const banner = `/* eslint-disable */
// GENERATED FILE - DO NOT EDIT.
// Source: solution/contracts/schemas (contract v0). Regenerate: npm run contracts:types
// Runtime validation uses the JSON Schemas directly (src/server/contracts/validators.ts).`;

const ts = await compile(await bundle(), "OsirisContractsV0", {
  bannerComment: banner,
  additionalProperties: false,
  unreachableDefinitions: true,
  strictIndexSignatures: true,
  maxItems: -1,
  format: true,
  style: { singleQuote: false, printWidth: 120 },
});

if (process.argv.includes("--check")) {
  const current = await readFile(outFile, "utf8").catch(() => "");
  if (current !== ts) {
    console.error("contracts.generated.ts is out of date: run `npm run contracts:types`");
    process.exit(1);
  }
  console.log("contracts.generated.ts is up to date");
} else {
  await writeFile(outFile, ts);
  console.log(`wrote ${path.relative(process.cwd(), outFile)}`);
}
