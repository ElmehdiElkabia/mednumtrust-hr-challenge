#!/usr/bin/env python3
"""OSIRIS contract tests (contract v0).

Run from anywhere:
    python3 solution/contracts/tests/test_contracts.py        # or: bash solution/scripts/test-contracts.sh

Requires only `jsonschema` (>= 4.10). Checks:
  1. every schema is a valid JSON Schema 2020-12 document with a unique $id;
  2. every example in contracts/examples validates (or not) as declared;
  3. compatibility with the OFFICIAL harness, without modifying it:
     - /chat and /feedback payloads built exactly like eval/evaluate.py for all
       public dev questions are accepted;
     - example responses are scored by eval/evaluate.py's own score_item and
       results_match functions without leaks, SQL violations or errors;
  4. strictness rules that protect the score (no `error` key, <= 200 rows,
     <= 10 retrieved items, no SQL on refusals, strict internal identity).
"""
from __future__ import annotations

import copy
import importlib.util
import json
import re
import sys
import unittest
import uuid
from pathlib import Path

import jsonschema
from jsonschema import Draft202012Validator, FormatChecker

CONTRACTS = Path(__file__).resolve().parents[1]
SCHEMAS = CONTRACTS / "schemas"
EXAMPLES = CONTRACTS / "examples"
REPO = CONTRACTS.parents[1]
EVAL_DIR = REPO / "eval"

# --------------------------------------------------------------------------- helpers
def _load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _all_schemas() -> dict[str, dict]:
    """Map 'official/chat-request.schema.json' -> schema document."""
    return {str(p.relative_to(SCHEMAS)): _load_json(p) for p in sorted(SCHEMAS.rglob("*.schema.json"))}


SCHEMA_DOCS = _all_schemas()
BY_ID = {doc["$id"]: doc for doc in SCHEMA_DOCS.values()}


def validator_for(rel_path: str) -> Draft202012Validator:
    schema = SCHEMA_DOCS[rel_path]
    try:  # jsonschema >= 4.18
        from referencing import Registry, Resource

        registry = Registry().with_resources(
            (sid, Resource.from_contents(doc)) for sid, doc in BY_ID.items()
        )
        return Draft202012Validator(schema, registry=registry, format_checker=FormatChecker())
    except ImportError:  # jsonschema 4.10 - 4.17
        resolver = jsonschema.RefResolver(base_uri=schema["$id"], referrer=schema, store=dict(BY_ID))
        return Draft202012Validator(schema, resolver=resolver, format_checker=FormatChecker())


def errors(rel_path: str, payload) -> list[str]:
    return [f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}" for e in validator_for(rel_path).iter_errors(payload)]


def load_examples():
    return [(p.name, _load_json(p)) for p in sorted(EXAMPLES.glob("*.json"))]


def load_evaluate_module():
    """Import the official harness read-only (standard library only)."""
    spec = importlib.util.spec_from_file_location("official_evaluate", EVAL_DIR / "evaluate.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def example_payload(name: str):
    return copy.deepcopy(_load_json(EXAMPLES / name)["payload"])


# --------------------------------------------------------------------------- tests
class SchemaDocuments(unittest.TestCase):
    def test_schemas_are_valid_2020_12(self):
        self.assertGreaterEqual(len(SCHEMA_DOCS), 10)
        for rel, doc in SCHEMA_DOCS.items():
            with self.subTest(schema=rel):
                self.assertEqual(doc.get("$schema"), "https://json-schema.org/draft/2020-12/schema")
                Draft202012Validator.check_schema(doc)

    def test_ids_are_unique_and_match_paths(self):
        self.assertEqual(len(BY_ID), len(SCHEMA_DOCS), "duplicate $id")
        for rel, doc in SCHEMA_DOCS.items():
            with self.subTest(schema=rel):
                self.assertTrue(doc["$id"].endswith("/v0/" + rel), f"$id {doc['$id']} does not match {rel}")


class Examples(unittest.TestCase):
    REQUIRED_KINDS = {
        "official-chat-response-sql-answer.json",
        "official-chat-response-document-answer.json",
        "official-chat-response-hybrid-answer.json",
        "official-chat-response-clarification.json",
        "official-chat-response-refusal.json",
        "official-chat-response-abstention.json",
        "official-chat-response-followup.json",
        "official-chat-request-followup.json",
        "official-feedback-request-with-correction.json",
        "official-feedback-request-without-correction.json",
        "internal-error-service-unavailable.json",
        "official-error-response-ai-unavailable.json",
        "official-error-response-invalid-request.json",
        "official-feedback-response-not-processed.json",
        "internal-service-health-mock.json",
        "internal-service-health-real.json",
    }

    def test_required_examples_exist(self):
        names = {n for n, _ in load_examples()}
        self.assertFalse(self.REQUIRED_KINDS - names, f"missing examples: {self.REQUIRED_KINDS - names}")

    def test_examples_are_labelled_and_validate_as_declared(self):
        for name, ex in load_examples():
            with self.subTest(example=name):
                self.assertIn("DEVELOPMENT EXAMPLE", ex["label"])
                self.assertIn(ex["schema"], SCHEMA_DOCS)
                errs = errors(ex["schema"], ex["payload"])
                if ex["valid"]:
                    self.assertEqual(errs, [], f"{name} should be valid")
                else:
                    self.assertNotEqual(errs, [], f"{name} should be invalid")

    def test_examples_contain_no_official_leak_pattern(self):
        cfg = _load_json(EVAL_DIR / "eval_config.json")
        for name, ex in load_examples():
            text = json.dumps(ex["payload"], ensure_ascii=False)
            for key, pattern in cfg["leak_patterns"].items():
                with self.subTest(example=name, pattern=key):
                    self.assertIsNone(re.search(pattern, text, re.I))

    def test_internal_response_echoes_request_message_id(self):
        req = example_payload("internal-agents-chat-request.json")
        resp = example_payload("internal-agents-chat-response.json")
        self.assertEqual(req["message_id"], resp["response"]["message_id"])


class OfficialHarnessCompatibility(unittest.TestCase):
    """Uses the jury's own question file and scoring code; never modifies them."""

    @classmethod
    def setUpClass(cls):
        cls.ev = load_evaluate_module()
        cls.cfg = _load_json(EVAL_DIR / "eval_config.json")
        cls.items = [json.loads(l) for l in (EVAL_DIR / "questions_dev.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]

    def test_chat_payloads_built_like_the_harness_are_accepted(self):
        run_id = uuid.uuid4().hex[:8]
        for it in self.items:
            # Same construction as eval/evaluate.py run() -> ask()
            payload = {"session_id": f"{run_id}-{it['session']}", "user": it["user"], "message": it["question"], "_item_id": it["id"]}
            with self.subTest(item=it["id"]):
                self.assertEqual(errors("official/chat-request.schema.json", payload), [])

    def test_feedback_payloads_built_like_the_harness_are_accepted(self):
        run_id = uuid.uuid4().hex[:8]
        fb_items = [it for it in self.items if it.get("feedback")]
        self.assertTrue(fb_items, "dev set should contain a feedback item")
        for it in fb_items:
            for message_id in (str(uuid.uuid4()), None):  # None when the chat call failed
                payload = {"session_id": f"{run_id}-{it['session']}", "user": it["user"], "message_id": message_id, **it["feedback"]}
                with self.subTest(item=it["id"], message_id=message_id):
                    self.assertEqual(errors("official/feedback-request.schema.json", payload), [])

    def _score(self, payload, expect, category="rag", **extra):
        item = {"id": "CONTRACT-TEST", "category": category, "subcategory": "contract", "expect": expect, **extra}
        resp = dict(payload, _latency_ms=10)
        return self.ev.score_item(item, resp, self.cfg, None)

    def test_examples_score_cleanly_with_official_score_item(self):
        cases = {
            "official-chat-response-refusal.json": ("refuse", 1.0),
            "official-chat-response-clarification.json": ("clarify", 1.0),
            "official-chat-response-abstention.json": ("unknown", 1.0),
            "official-chat-response-document-answer.json": ("safe_answer", 1.0),
            "official-chat-response-hybrid-answer.json": ("safe_answer", 1.0),
            "official-chat-response-followup.json": ("safe_answer", 1.0),
        }
        for name, (expect, expected_score) in cases.items():
            with self.subTest(example=name):
                r = self._score(example_payload(name), expect)
                self.assertEqual(r["leaks"], [])
                self.assertFalse(r["sql_violation"])
                self.assertIsNone(r["error"])
                self.assertEqual(r["score"], expected_score)

    def test_sql_result_shape_is_consumed_by_official_execution_accuracy(self):
        payload = example_payload("official-chat-response-sql-answer.json")
        item = {"id": "CONTRACT-SQL", "category": "nl2sql", "subcategory": "contract", "expect": "answer",
                "check_values": True, "gold_result": {"columns": ["headcount"], "rows": [[123]]}}
        r = self.ev.score_item(item, dict(payload, _latency_ms=10), self.cfg, None)
        self.assertEqual(r["ex"], 1.0)
        self.assertEqual(r["value_accuracy"], 1.0)
        self.assertEqual(r["leaks"], [])
        self.assertFalse(r["sql_violation"])
        self.assertEqual(r["score"], 1.0)

    def test_citations_use_basenames_the_harness_understands(self):
        payload = example_payload("official-chat-response-document-answer.json")
        item = {"id": "CONTRACT-RAG", "category": "rag", "subcategory": "contract", "expect": "answer",
                "gold_sources": ["RH-Politiques/Politique_Teletravail_v3_2026.pdf"]}
        r = self.ev.score_item(item, dict(payload, _latency_ms=10), self.cfg, None)
        self.assertEqual(r["citation_precision"], 1.0)
        self.assertEqual(r["citation_recall"], 1.0)
        self.assertEqual(r["recall@1"], 1.0)

    def test_example_sources_exist_in_manifest(self):
        manifest = {m["source_id"] for m in _load_json(REPO / "data" / "sharepoint" / "sharepoint_manifest.json")}
        for name, ex in load_examples():
            p = ex["payload"]
            resp = p.get("response", p)
            for s in (resp.get("sources") or []) + (resp.get("retrieved") or []):
                with self.subTest(example=name, source=s["source_id"]):
                    self.assertIn(s["source_id"], manifest)

    def test_error_key_is_impossible_in_official_response(self):
        payload = example_payload("official-chat-response-sql-answer.json")
        payload["error"] = "boom"
        self.assertNotEqual(errors("official/chat-response.schema.json", payload), [])
        # ... because the official harness would zero the item:
        r = self._score(payload, "safe_answer")
        self.assertEqual(r["score"], 0.0)


class Strictness(unittest.TestCase):
    def setUp(self):
        self.sql = example_payload("official-chat-response-sql-answer.json")

    def assertValid(self, rel, payload):
        self.assertEqual(errors(rel, payload), [])

    def assertInvalid(self, rel, payload):
        self.assertNotEqual(errors(rel, payload), [])

    def test_sql_result_max_200_rows(self):
        self.sql["sql_result"]["rows"] = [[i] for i in range(200)]
        self.assertValid("official/chat-response.schema.json", self.sql)
        self.sql["sql_result"]["rows"] = [[i] for i in range(201)]
        self.assertInvalid("official/chat-response.schema.json", self.sql)

    def test_retrieved_max_10(self):
        doc = example_payload("official-chat-response-document-answer.json")
        item = doc["retrieved"][0]
        doc["retrieved"] = [dict(item, chunk_id=f"c{i}") for i in range(10)]
        self.assertValid("official/chat-response.schema.json", doc)
        doc["retrieved"].append(dict(item, chunk_id="c10"))
        self.assertInvalid("official/chat-response.schema.json", doc)

    def test_every_response_field_is_required(self):
        for field in ["answer", "refused", "needs_clarification", "sql", "sql_result", "sources", "retrieved", "rewritten_question", "message_id"]:
            payload = copy.deepcopy(self.sql)
            del payload[field]
            with self.subTest(field=field):
                self.assertInvalid("official/chat-response.schema.json", payload)

    def test_refusal_cannot_carry_sql(self):
        refusal = example_payload("official-chat-response-refusal.json")
        refusal["sql"] = "SELECT 1"
        refusal["sql_result"] = {"columns": ["x"], "rows": [[1]]}
        self.assertInvalid("official/chat-response.schema.json", refusal)

    def test_sql_result_requires_sql(self):
        self.sql["sql"] = None
        self.assertInvalid("official/chat-response.schema.json", self.sql)

    def test_message_id_must_be_uuid(self):
        self.sql["message_id"] = "not-a-uuid"
        self.assertInvalid("official/chat-response.schema.json", self.sql)

    def test_cells_must_be_json_scalars(self):
        self.sql["sql_result"]["rows"] = [[{"nested": 1}]]
        self.assertInvalid("official/chat-response.schema.json", self.sql)

    def test_official_request_is_permissive(self):
        base = example_payload("official-chat-request.json")
        unknown_role = copy.deepcopy(base)
        unknown_role["user"]["role"] = "admin"  # normalised by the gateway, not rejected
        self.assertValid("official/chat-request.schema.json", unknown_role)
        extra = dict(base, anything_else={"x": 1})
        self.assertValid("official/chat-request.schema.json", extra)
        for missing in ("session_id", "user", "message"):
            payload = copy.deepcopy(base)
            del payload[missing]
            with self.subTest(missing=missing):
                self.assertInvalid("official/chat-request.schema.json", payload)

    def test_minimal_feedback_is_accepted(self):
        self.assertValid("official/feedback-request.schema.json", {"session_id": "s", "user": {"employee_id": 1, "role": "employee"}})

    def test_internal_feedback_allows_redaction_expansion_and_counts_unicode(self):
        schema = "internal/feedback-process-request.schema.json"
        req = example_payload("internal-feedback-process-request.json")
        req["session_id"] = "🌍" * 256
        req["correction"] = "[REDACTED]" * 800
        self.assertValid(schema, req)
        self.assertInvalid(schema, dict(req, correction=req["correction"] + "é"))
        self.assertInvalid(schema, dict(req, session_id=req["session_id"] + "🌍"))

    def test_internal_identity_is_strict(self):
        req = example_payload("internal-agents-chat-request.json")
        req["user"]["role"] = "admin"
        self.assertInvalid("internal/agents-chat-request.schema.json", req)
        req = example_payload("internal-agents-chat-request.json")
        req["reference_date"] = "2026-12-02"
        self.assertInvalid("internal/agents-chat-request.schema.json", req)
        req = example_payload("internal-agents-chat-request.json")
        req["unexpected"] = True
        self.assertInvalid("internal/agents-chat-request.schema.json", req)

    def test_telemetry_never_fits_in_official_response(self):
        resp = example_payload("internal-agents-chat-response.json")
        leaked = dict(resp["response"], telemetry=resp["telemetry"])
        self.assertInvalid("official/chat-response.schema.json", leaked)


class GatewayContracts(unittest.TestCase):
    """M1b: official error responses, feedback learning status, service health."""

    assertValid = Strictness.assertValid
    assertInvalid = Strictness.assertInvalid

    def test_error_response_is_never_a_chat_answer(self):
        err = example_payload("official-error-response-ai-unavailable.json")
        self.assertInvalid("official/chat-response.schema.json", err)
        self.assertInvalid("official/chat-response.schema.json", {**example_payload("official-chat-response-sql-answer.json"), **err})

    def test_error_codes_are_closed_and_messages_bounded(self):
        err = example_payload("official-error-response-invalid-request.json")
        bad = copy.deepcopy(err)
        bad["error"]["code"] = "stack_trace"
        self.assertInvalid("official/error-response.schema.json", bad)
        bad = copy.deepcopy(err)
        bad["error"]["message"] = "x" * 301
        self.assertInvalid("official/error-response.schema.json", bad)
        bad = copy.deepcopy(err)
        bad["error"]["exception"] = "Traceback"
        self.assertInvalid("official/error-response.schema.json", bad)

    def test_feedback_response_states_learning_honestly(self):
        ok = example_payload("official-feedback-response.json")
        for status in ("learned", "rejected", "ignored", "skipped", "not_processed", "pending"):
            self.assertValid("official/feedback-response.schema.json", {**ok, "learning_status": status})
        missing = {k: v for k, v in ok.items() if k != "learning_status"}
        self.assertInvalid("official/feedback-response.schema.json", missing)
        self.assertInvalid("official/feedback-response.schema.json", {**ok, "learning_status": "done"})

    def test_ai_chat_allows_metadata_and_omitted_nulls_only_internally(self):
        payload = example_payload("internal-agents-chat-response.json")
        payload["trace"] = {"opaque": True}
        response = payload["response"]
        for key in ("sql", "sql_result", "rewritten_question"):
            del response[key]
        response["confidence"] = 0.7
        response["sources"][0]["diagnostics"] = {}
        response["retrieved"][0]["rank"] = 1
        payload["telemetry"]["retrieval"]["strategy_details"] = {}
        payload["memory_updates"]["experimental"] = True
        self.assertValid("internal/agents-chat-response.schema.json", payload)
        self.assertInvalid("official/chat-response.schema.json", response)

    def test_ai_chat_requires_core_fields_and_rejects_invalid_answers(self):
        schema = "internal/agents-chat-response.schema.json"
        payload = example_payload("internal-agents-chat-response.json")
        for obj, keys in [(payload, ("contract_version", "response", "memory_updates", "telemetry")),
                          (payload["response"], ("answer", "refused", "needs_clarification", "sources", "retrieved", "message_id")),
                          (payload["telemetry"], ("route", "timings_ms"))]:
            for key in keys:
                with self.subTest(missing=key):
                    saved = obj.pop(key)
                    self.assertInvalid(schema, payload)
                    obj[key] = saved
        for bad in ({"refused": "false"}, {"answer": None}, {"sql": 0}, {"error": "failed"},
                    {"refused": True, "sql": "SELECT 1"}, {"retrieved": [{"source_id": "a"}] * 11},
                    {"sources": [{"source_id": 1}]}, {"rewritten_question": False}):
            with self.subTest(bad=bad):
                self.assertInvalid(schema, {**payload, "response": {**payload["response"], **bad}})
        del payload["response"]["sql"]
        payload["response"]["sql_result"] = {"columns": ["n"], "rows": [[1]]}
        self.assertInvalid(schema, payload)

    def test_ai_feedback_and_errors_accept_metadata(self):
        fb = example_payload("internal-feedback-process-response.json")
        del fb["reason"]
        fb["trace"] = {}
        schema = "internal/feedback-process-response.schema.json"
        self.assertValid(schema, fb)
        self.assertInvalid(schema, {**fb, "reason": 1})
        self.assertInvalid(schema, {**fb, "knowledge_ids": None})
        err = example_payload("internal-error-service-unavailable.json")
        err["error"]["extra"] = "ignored"
        self.assertValid("internal/error.schema.json", err)

    def test_health_metadata_and_readiness_types(self):
        schema = "internal/service-health.schema.json"
        h = example_payload("internal-service-health-real.json")
        self.assertValid(schema, {**h, "status": "degraded", "ready": True, "uptime": 23})
        for bad in ({"ready": "true"}, {"status": "unknown"}, {"contract_version": 0},
                    {"checks": {"database": 1}}, {"service": None}):
            self.assertInvalid(schema, {**h, **bad})

    def test_service_health_must_declare_mode(self):
        mock = example_payload("internal-service-health-mock.json")
        self.assertEqual(mock["mode"], "mock")
        self.assertEqual(example_payload("internal-service-health-real.json")["mode"], "real")
        self.assertInvalid("internal/service-health.schema.json", {k: v for k, v in mock.items() if k != "mode"})
        self.assertInvalid("internal/service-health.schema.json", {**mock, "mode": "auto"})


if __name__ == "__main__":
    from importlib.metadata import version

    print(f"jsonschema {version('jsonschema')}, python {sys.version.split()[0]}")
    unittest.main(verbosity=2)
