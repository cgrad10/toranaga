#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
PYTHON_BIN="${REPO_ROOT}/services/ingest/.venv/bin/python"

if [ ! -x "${PYTHON_BIN}" ]; then
  echo "error: missing ${PYTHON_BIN}"
  echo "setup: cd services/ingest && python3 -m venv .venv && source .venv/bin/activate && pip install -e '.[dev]'"
  exit 1
fi

if ! "${PYTHON_BIN}" -c "import pytest" >/dev/null 2>&1; then
  echo "error: pytest is not installed in services/ingest/.venv"
  echo "setup: cd services/ingest && source .venv/bin/activate && pip install -e '.[dev]'"
  exit 1
fi

cd "${REPO_ROOT}/services/ingest"
exec "${PYTHON_BIN}" -m pytest tests "$@"
