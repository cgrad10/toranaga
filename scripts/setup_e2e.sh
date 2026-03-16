#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
E2E_PYTHON="${REPO_ROOT}/.venv-e2e/bin/python"

if [[ ! -x "${E2E_PYTHON}" ]]; then
  python3 -m venv "${REPO_ROOT}/.venv-e2e"
fi

"${E2E_PYTHON}" -m pip install --upgrade pip
"${E2E_PYTHON}" -m pip install -r "${REPO_ROOT}/tests/e2e/requirements.txt"
"${E2E_PYTHON}" -m playwright install chromium

echo "E2E environment ready at ${REPO_ROOT}/.venv-e2e"
