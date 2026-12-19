#!/usr/bin/env python3
"""Static checks on the rendered Compose model.

    docker compose config --format json | python3 scripts/check_compose_config.py

Fails (exit 1) and lists every violated rule. Prints nothing secret: only
service names, images and structural facts are reported.
"""
import json
import sys

PINNED_IMAGE_PREFIX = "pgvector/pgvector:0.8.1-pg16@sha256:"
FORBIDDEN_SERVICES = {"adminer", "ollama", "pgadmin"}


def main() -> int:
    model = json.load(sys.stdin)
    services = model.get("services", {})
    problems: list[str] = []

    def need(cond: bool, msg: str) -> None:
        if not cond:
            problems.append(msg)

    need(set(services) == {"db", "init"}, f"M1a must define exactly db and init, got {sorted(services)}")
    need(not FORBIDDEN_SERVICES & set(services), "Adminer/Ollama/pgAdmin must not be compose services")

    for name, svc in services.items():
        need(str(svc.get("image", "")).startswith(PINNED_IMAGE_PREFIX), f"{name}: image must be pinned by digest ({PINNED_IMAGE_PREFIX}...)")
        need(not svc.get("ports"), f"{name}: must not publish ports")
        need(not svc.get("privileged"), f"{name}: must not be privileged")
        need(svc.get("network_mode") is None, f"{name}: must use the compose network")

    db = services.get("db", {})
    need(bool(db.get("healthcheck", {}).get("test")), "db: healthcheck required")
    need(any(v.get("type") == "volume" and v.get("target") == "/var/lib/postgresql/data" for v in db.get("volumes", [])),
         "db: data directory must be a named volume")
    need(db.get("restart") == "unless-stopped", "db: restart policy should be unless-stopped")

    init = services.get("init", {})
    need(init.get("depends_on", {}).get("db", {}).get("condition") == "service_healthy", "init: must wait for db service_healthy")
    need(init.get("restart") == "no", "init: must be one-shot (restart: no)")
    binds = {v.get("target"): v for v in init.get("volumes", [])}
    for target in ("/osiris/database", "/osiris/data/hris"):
        need(target in binds, f"init: missing mount {target}")
        need(binds.get(target, {}).get("read_only") is True, f"init: {target} must be mounted read-only")
    need(str(binds.get("/osiris/data/hris", {}).get("source", "")).rstrip("/").endswith("data/hris"),
         "init: HRIS mount must reference the original ../data/hris in place")
    env = init.get("environment", {})
    for key in ("POSTGRES_DB", "POSTGRES_SUPERUSER", "POSTGRES_SUPERUSER_PASSWORD",
                "OSIRIS_WEB_DB_PASSWORD", "OSIRIS_AI_DB_PASSWORD", "OSIRIS_INGESTION_DB_PASSWORD"):
        need(bool(env.get(key)), f"init: {key} must resolve to a non-empty value")
    need(not any(k.startswith("LLM_") for k in env), "init must not require LLM settings")

    nets = model.get("networks", {})
    need(nets.get("backend", {}).get("internal") is True, "backend network must be internal")
    need("pgdata" in model.get("volumes", {}), "named volume pgdata required")

    if problems:
        print("compose config: FAIL")
        for p in problems:
            print(f"  - {p}")
        return 1
    print(f"compose config: OK ({len(services)} services: {', '.join(sorted(services))}; no published ports; internal network; pinned image)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
