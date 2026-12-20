"""Phase 1 environment check. Run: .venv/bin/python scripts/check_environment.py"""
from __future__ import annotations

import math
import subprocess
import sys
import time
from importlib import metadata
from pathlib import Path

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

PACKAGES = ["ollama", "python-dotenv", "pydantic", "pydantic-settings", "httpx"]
VAULT_DIRS = ["00-inbox", "10-policies", "20-business-rules", "30-knowledge",
              "40-validated-feedback", "50-sql-examples", "90-archive", "99-templates"]

results: list[bool] = []
_settings = None
_settings_error = ""


def report(name: str, ok: bool | None, detail: str = "") -> None:
    """ok=None means skipped (not counted as failure)."""
    label = "SKIP" if ok is None else ("PASS" if ok else "FAIL")
    if ok is not None:
        results.append(ok)
    print(f"[{label}] {name}: {detail}")


def safe(exc: Exception) -> str:
    """Short error text. Validation errors name the setting but never its value."""
    if hasattr(exc, "errors") and callable(exc.errors):
        return "; ".join(f"{'.'.join(map(str, e['loc'])).upper()}: {e['msg']}"
                         for e in exc.errors(include_input=False, include_url=False))
    return f"{type(exc).__name__}: {str(exc).splitlines()[0][:150] if str(exc) else ''}"


def parse_env(path: Path) -> dict[str, str]:
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def has_model(names: set[str], model: str) -> bool:
    return model in names or (":" not in model and f"{model}:latest" in names)


def check_python() -> None:
    v = sys.version_info
    report("Python version", (v.major, v.minor) == (3, 12), f"{v.major}.{v.minor}.{v.micro}")


def check_venv() -> None:
    expected = (SOLUTION_DIR / ".venv").resolve()
    ok = Path(sys.prefix).resolve() == expected
    report("Virtual environment", ok, f"prefix={sys.prefix}")


def check_deps() -> None:
    pins = {}
    req = SOLUTION_DIR / "requirements.txt"
    if req.exists():
        for line in req.read_text().splitlines():
            if "==" in line:
                n, v = line.strip().split("==", 1)
                pins[n.lower()] = v
    problems, shown = [], []
    for pkg in PACKAGES:
        try:
            ver = metadata.version(pkg)
            mod = pkg.replace("-", "_")
            if pkg == "python-dotenv":
                mod = "dotenv"
            __import__(mod)
        except Exception as e:
            problems.append(f"{pkg}: {safe(e)}")
            continue
        shown.append(f"{pkg} {ver}")
        if pins.get(pkg) != ver:
            problems.append(f"{pkg} installed {ver} != pinned {pins.get(pkg)}")
    report("Dependencies", not problems, ", ".join(shown) + (" | " + "; ".join(problems) if problems else ""))


def check_config() -> None:
    global _settings, _settings_error
    env, example = SOLUTION_DIR / ".env", SOLUTION_DIR / ".env.example"
    if not env.exists():
        report(".env file", False, "missing")
    elif not example.exists():
        report(".env file", False, ".env.example missing")
    else:
        # .env.example also documents the platform (docker-compose.yml): only the agent's own settings count here.
        from config import Settings
        wanted = {key for key in parse_env(example) if key.lower() in Settings.model_fields}
        missing = sorted(wanted - set(parse_env(env)))
        report(".env file", not missing, "all agent variables present" if not missing else f"missing: {missing}")
    try:
        from config import get_settings
        _settings = get_settings()
        report("Settings validation", True, f"app={_settings.app_name} env={_settings.app_env}")
    except Exception as e:
        _settings_error = safe(e)
        report("Settings validation", False, _settings_error)
    try:
        r = subprocess.run(["git", "check-ignore", "-q", ".env"], cwd=SOLUTION_DIR, timeout=10)
        report(".env ignored by Git", r.returncode == 0, "ignored" if r.returncode == 0 else "NOT ignored")
    except Exception as e:
        report(".env ignored by Git", False, safe(e))


def need_settings(name: str) -> bool:
    if _settings is None:
        report(name, False, f"settings unavailable ({_settings_error})")
        return False
    return True


def fetch_json(path: str):
    import httpx
    r = httpx.get(_settings.ollama_base_url + path, timeout=5)
    r.raise_for_status()
    return r.json()


def check_ollama() -> set[str] | None:
    if not need_settings("Ollama availability"):
        return None
    try:
        ver = fetch_json("/api/version").get("version")
        report("Ollama availability", True, f"{_settings.ollama_base_url} version {ver}")
        tags = fetch_json("/api/tags")
        return {m.get("name", "") for m in tags.get("models", [])}
    except Exception as e:
        report("Ollama availability", False, safe(e))
        return None


def client():
    import ollama
    return ollama.Client(host=_settings.ollama_base_url, timeout=_settings.llm_timeout)


def check_chat(names: set[str] | None) -> None:
    if not need_settings("Chat model availability"):
        return
    if names is None:
        report("Chat model availability", False, "Ollama unreachable")
        return
    m = _settings.llm_model
    if not has_model(names, m):
        report("Chat model availability", False, f"{m} not installed")
        report("Chat generation FR/EN", False, "model not installed")
        return
    report("Chat model availability", True, m)
    c = client()
    for lang, prompt in (("FR", "Dis bonjour en une courte phrase en français."),
                         ("EN", "Say hello in one short English sentence.")):
        t = time.time()
        try:
            r = c.chat(model=m, messages=[{"role": "user", "content": prompt}],
                       options={"temperature": _settings.llm_temperature,
                                "num_ctx": _settings.llm_context_length, "num_predict": 40},
                       keep_alive=0 if lang == "EN" else "1m")
            text = (r["message"]["content"] or "").strip()
            report(f"Chat generation {lang}", bool(text), f"{time.time() - t:.1f}s -> {text[:120]!r}")
        except Exception as e:
            report(f"Chat generation {lang}", False, safe(e))


def check_embedding(names: set[str] | None) -> None:
    if not need_settings("Embedding model availability"):
        return
    if names is None:
        report("Embedding model availability", False, "Ollama unreachable")
        return
    m = _settings.embedding_model
    if not has_model(names, m):
        report("Embedding model availability", False, f"{m} not installed")
        report("Embedding dimensions", False, "model not installed")
        return
    report("Embedding model availability", True, m)
    try:
        r = client().embed(model=m, input="Politique de congés payés", keep_alive=0)
        vec = list(r["embeddings"][0])
        ok = bool(vec) and all(isinstance(x, (int, float)) and math.isfinite(x) for x in vec) and any(vec)
        report("Embedding dimensions", ok, f"{len(vec)} dimensions")
    except Exception as e:
        report("Embedding dimensions", False, safe(e))


def check_vault() -> None:
    if not need_settings("Obsidian vault structure"):
        return
    if not _settings.obsidian_enabled:
        report("Obsidian vault structure", None, "OBSIDIAN_ENABLED=false")
        return
    v = _settings.obsidian_vault_path
    problems = [d for d in ["README.md", *VAULT_DIRS] if not (v / d).exists()]
    if SOLUTION_DIR.resolve() not in v.parents:
        problems.append("vault not inside solution/")
    if Path("~/brain").expanduser().resolve() in [v, *v.parents]:
        problems.append("vault inside ~/brain")
    report("Obsidian vault structure", not problems, str(v) if not problems else f"problems: {problems}")


def main() -> int:
    check_python()
    check_venv()
    check_deps()
    check_config()
    names = check_ollama()
    check_chat(names)
    check_embedding(names)
    check_vault()
    passed = sum(results)
    print(f"\nTotal: {passed}/{len(results)} passed")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
