# syntax=docker/dockerfile:1
# =============================================================================
# OSIRIS HR agent (FastAPI, internal port 8001).
# Build context: solution/  (the agent's Python code lives there for now)
#   docker build -f apps/agents/Dockerfile .
# The image holds code only. Secrets come from the environment at runtime and the
# challenge data is mounted read-only at /osiris/data (docker-compose.yml).
# =============================================================================
ARG PYTHON_IMAGE=python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14
FROM ${PYTHON_IMAGE}

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Same layout as the repository: the code finds the data at ../data (/osiris/data).
WORKDIR /osiris/solution
COPY requirements.txt ./
RUN pip install -r requirements.txt

COPY *.py ./
COPY database ./database
COPY tools ./tools
COPY nl2sql ./nl2sql
COPY ingestion ./ingestion
COPY scripts/setup_database.py scripts/ingest_documents.py scripts/check_environment.py ./scripts/

RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin agent
USER agent
EXPOSE 8001
# internal_api: the gateway's contract (contracts/schemas/internal). api.py is the agent's standalone service.
CMD ["uvicorn", "internal_api:app", "--host", "0.0.0.0", "--port", "8001", "--no-server-header"]
