#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
E2E_PYTHON="${REPO_ROOT}/.venv-e2e/bin/python"
API_PYTHON="${REPO_ROOT}/services/api/.venv/bin/python"
INGEST_PYTHON="${REPO_ROOT}/services/ingest/.venv/bin/python"

if [[ ! -x "${E2E_PYTHON}" ]]; then
  echo "error: missing ${E2E_PYTHON}"
  echo "setup: ./scripts/setup_e2e.sh"
  exit 1
fi

if [[ ! -x "${API_PYTHON}" || ! -x "${INGEST_PYTHON}" ]]; then
  echo "error: missing service virtual environments"
  echo "setup: npm run setup"
  exit 1
fi

cd "${REPO_ROOT}"
exec "${E2E_PYTHON}" -m pytest -c tests/e2e/pytest.ini tests/e2e "$@"
