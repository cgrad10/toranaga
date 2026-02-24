#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
PYTHON_BIN="${REPO_ROOT}/services/api/.venv/bin/python"
API_PORT="${API_PORT:-8000}"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  cat <<'EOF'
Usage: ./scripts/run_api.sh [uvicorn_args...]

Env:
  API_PORT=8000
EOF
  exit 0
fi

if [[ ! -x "${PYTHON_BIN}" ]]; then
  echo "error: missing ${PYTHON_BIN}"
  echo "run: npm run setup"
  exit 1
fi

cd "${REPO_ROOT}/services/api"
exec "${PYTHON_BIN}" -m uvicorn app.main:app --reload --port "${API_PORT}" "$@"
