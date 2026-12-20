#!/usr/bin/env python3
"""Static checks on the rendered Compose model.

    docker compose config --format json | python3 scripts/check_compose_config.py
    docker compose -f docker-compose.yml -f compose.stub.yml config --format json \
        | python3 scripts/check_compose_config.py --stub
    OSIRIS_AI_NETWORK_INTERNAL=false docker compose config --format json \
        | python3 scripts/check_compose_config.py --hosted

Fails (exit 1) and lists every violated rule. Prints nothing secret: only
service names, images and structural facts are reported.
"""
import json
import sys

PINNED_DB_IMAGE = "pgvector/pgvector:0.8.1-pg16@sha256:"
PINNED_NODE_IMAGE = "node:26-alpine@sha256:"
FORBIDDEN_SERVICES = {"adminer", "pgadmin"}
REAL_AI = {"ollama", "models", "agents-init", "agents"}


def main() -> int:
    stub = "--stub" in sys.argv
    hosted = "--hosted" in sys.argv  # --agents is accepted for older callers: the base always has the real AI
    model = json.load(sys.stdin)
    services = model.get("services", {})
    problems: list[str] = []

    def need(cond: bool, msg: str) -> None:
        if not cond:
            problems.append(msg)

    expected = {"db", "init", "web"} | ({"agents-stub"} if stub else REAL_AI)
    need(set(services) == expected, f"expected services {sorted(expected)}, got {sorted(services)}")
    need(not (stub and REAL_AI & set(services)), "real and mock services must stay separate")
    need(not FORBIDDEN_SERVICES & set(services), "Adminer/pgAdmin must not be in the base compose file (compose.dev-tools.yml)")
    if not stub:
        need("agents-stub" not in services, "the development stub must never be in the base compose file")

    for name, svc in services.items():
        need(not svc.get("privileged"), f"{name}: must not be privileged")
        need(svc.get("network_mode") is None, f"{name}: must use the compose networks")
        if name != "web":
            need(not svc.get("ports"), f"{name}: must not publish ports (only web does)")
    for name in ("db", "init"):
        need(str(services.get(name, {}).get("image", "")).startswith(PINNED_DB_IMAGE), f"{name}: image must be pinned by digest")

    db = services.get("db", {})
    need(bool(db.get("healthcheck", {}).get("test")), "db: healthcheck required")
    need(any(v.get("type") == "volume" and v.get("target") == "/var/lib/postgresql/data" for v in db.get("volumes", [])),
         "db: data directory must be a named volume")
    need(db.get("restart") == "unless-stopped", "db: restart policy should be unless-stopped")
    need(db.get("networks", {}).keys() == {"backend"}, "db: backend network only")

    init = services.get("init", {})
    need(init.get("depends_on", {}).get("db", {}).get("condition") == "service_healthy", "init: must wait for db service_healthy")
    need(init.get("networks", {}).keys() == {"backend"}, "init: backend network only")
    need(init.get("restart") == "no", "init: must be one-shot (restart: no)")
    binds = {v.get("target"): v for v in init.get("volumes", [])}
    for target in ("/osiris/database", "/osiris/data/hris"):
        need(target in binds, f"init: missing mount {target}")
        need(binds.get(target, {}).get("read_only") is True, f"init: {target} must be mounted read-only")
    need(str(binds.get("/osiris/data/hris", {}).get("source", "")).rstrip("/").endswith("data/hris"),
         "init: HRIS mount must reference the original ../data/hris in place")
    env = init.get("environment", {})
    for key in ("POSTGRES_DB", "POSTGRES_SUPERUSER", "POSTGRES_SUPERUSER_PASSWORD",
                "OSIRIS_WEB_DB_PASSWORD", "OSIRIS_AI_DB_PASSWORD", "OSIRIS_READER_DB_PASSWORD", "OSIRIS_INGESTION_DB_PASSWORD"):
        need(bool(env.get(key)), f"init: {key} must resolve to a non-empty value")
    need(not any(k.startswith("LLM_") for k in env), "init must not require LLM settings")

    web = services.get("web", {})
    need(web.get("build", {}).get("dockerfile") == "apps/web/Dockerfile", "web: built from apps/web/Dockerfile")
    deps = web.get("depends_on", {})
    need(deps.get("init", {}).get("condition") == "service_completed_successfully", "web: must wait for init to complete")
    need(deps.get("db", {}).get("condition") == "service_healthy", "web: must wait for a healthy db")
    ports = web.get("ports", [])
    need(len(ports) == 1 and ports[0].get("target") == 8000, "web: publishes exactly container port 8000")
    need(bool(web.get("healthcheck", {}).get("test")), "web: healthcheck required")
    need(web.get("networks", {}).keys() == {"backend", "edge"}, "web: backend + edge networks")
    wenv = web.get("environment", {})
    for key in ("OSIRIS_AI_CHAT_TIMEOUT_MS", "OSIRIS_AI_FEEDBACK_TIMEOUT_MS", "OSIRIS_AI_HEALTH_TIMEOUT_MS"):
        need(str(wenv.get(key, "")).isdigit(), f"web: missing or invalid {key}")
    need(wenv.get("OSIRIS_DB_USER") == "osiris_web", "web: must connect as osiris_web")
    need(not any(k.startswith("POSTGRES_SUPERUSER") or k.startswith("LLM_") for k in wenv), "web: no superuser or LLM credentials")
    need("OSIRIS_READER_DB_PASSWORD" not in wenv and "OSIRIS_AI_DB_PASSWORD" not in wenv,
         "web: keep reader and AI credentials out of the gateway")
    need(bool(wenv.get("OSIRIS_DB_PASSWORD")) and bool(wenv.get("OSIRIS_INTERNAL_API_TOKEN")), "web: credentials must resolve")
    need(wenv.get("OSIRIS_DEMO_MODE") == "false", "web: demo login must be off unless explicitly enabled (OSIRIS_DEMO_MODE)")
    need(wenv.get("OSIRIS_SESSION_COOKIE_SECURE") == "true", "web: session cookies must default to Secure")
    if stub:
        st = services.get("agents-stub", {})
        need(str(st.get("image", "")).startswith(PINNED_NODE_IMAGE), "agents-stub: node image pinned by digest")
        need(st.get("networks", {}).keys() == {"backend"}, "agents-stub: internal backend network only")
        need(wenv.get("OSIRIS_AI_MODE") == "mock", "stub overlay: web must run with OSIRIS_AI_MODE=mock")
        need(deps.get("agents-stub", {}).get("condition") == "service_healthy", "stub overlay: web waits for a healthy stub")
    else:
        need(wenv.get("OSIRIS_AI_MODE") in ("real", None) or wenv.get("OSIRIS_AI_MODE") == "real",
             "base: web must default to the real AI service (OSIRIS_AI_MODE=real)")

    nets = model.get("networks", {})
    need(nets.get("backend", {}).get("internal") is True, "backend network must be internal")
    if not stub:
        need("agents" not in deps, "web: liveness must not depend on the AI engine")
        agents_svc, setup = services.get("agents", {}), services.get("agents-init", {})
        ollama, models = services.get("ollama", {}), services.get("models", {})
        for name, svc in (("agents", agents_svc), ("agents-init", setup)):
            need(svc.get("networks", {}).keys() == {"backend", "ai_egress"}, f"{name}: backend and dedicated AI network only")
            need(svc.get("read_only") is True, f"{name}: read-only root filesystem")
            need(svc.get("image") == "osiris-agents:local", f"{name}: the agent image")
        need(setup.get("build", {}).get("dockerfile") == "apps/agents/Dockerfile", "agents-init: built from apps/agents/Dockerfile")
        need(setup.get("restart") == "no", "agents-init: must be one-shot (restart: no)")
        sdeps = setup.get("depends_on", {})
        need(sdeps.get("init", {}).get("condition") == "service_completed_successfully", "agents-init: must wait for init")
        need(sdeps.get("models", {}).get("condition") == "service_completed_successfully", "agents-init: must wait for the models")
        sbinds = {v.get("target"): v for v in setup.get("volumes", [])}
        need(sbinds.get("/osiris/data", {}).get("read_only") is True, "agents-init: challenge data mounted read-only")
        need(agents_svc.get("depends_on", {}).get("agents-init", {}).get("condition") == "service_completed_successfully",
             "agents: must wait for agents-init")
        need(bool(agents_svc.get("healthcheck", {}).get("test")), "agents: healthcheck required")
        aenv = agents_svc.get("environment", {})
        need(bool(aenv.get("OSIRIS_INTERNAL_API_TOKEN")), "agents: internal token must resolve")
        need(aenv.get("DB_USER") == "chatbot_ro", "agents: must connect as chatbot_ro")
        need(not any(k.startswith(("POSTGRES_", "DB_ADMIN", "DB_WRITER")) for k in aenv),
             "agents: no administrator or writer credentials at runtime")
        need(all(v.get("read_only") is True for v in agents_svc.get("volumes", [])), "agents: data mounts read-only")
        need(str(ollama.get("image", "")).startswith("ollama/ollama:") and "@sha256:" in str(ollama.get("image", "")),
             "ollama: official image, pinned by digest")
        need(ollama.get("networks", {}).keys() == {"ai_egress", "model_download"}, "ollama: AI network and model download only")
        need(any(v.get("type") == "volume" and v.get("target") == "/root/.ollama" for v in ollama.get("volumes", [])),
             "ollama: models in a named volume")
        need(models.get("restart") == "no" and models.get("networks", {}).keys() == {"ai_egress"},
             "models: one-shot, AI network only")
        on_download = sorted(n for n, svc in services.items() if "model_download" in svc.get("networks", {}))
        need(on_download == ["ollama"], f"only ollama may reach the internet for models, got {on_download}")
        need(nets.get("model_download", {}).get("internal", False) is False, "model_download must allow outbound access")
        egress = nets.get("ai_egress", {})
        need(egress.get("driver") == "bridge" and egress.get("internal", False) is not hosted,
             "unexpected AI network egress setting")
        need("ollama" in model.get("volumes", {}), "named volume ollama required")
    need("pgdata" in model.get("volumes", {}), "named volume pgdata required")

    if problems:
        print("compose config: FAIL")
        for p in problems:
            print(f"  - {p}")
        return 1
    print(f"compose config: OK ({len(services)} services: {', '.join(sorted(services))}; only web published; internal backend network)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
