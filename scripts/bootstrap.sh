#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

FORCE_NPM_INSTALL=0

usage() {
  cat <<'EOF'
Usage: ./scripts/bootstrap.sh [--force-npm-install]

Options:
  --force-npm-install  Run npm install even if node_modules already exists.
  -h, --help           Show this help text.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --force-npm-install)
      FORCE_NPM_INSTALL=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument '$1'"
      usage
      exit 1
      ;;
  esac
done

step() {
  echo
  echo "==> $1"
}

require_cmd() {
  local cmd="$1"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "error: missing required command '${cmd}'"
    exit 1
  fi
}

check_node_version() {
  local node_version
  node_version="$(node -v 2>/dev/null || true)"
  if [[ ! "${node_version}" =~ ^v([0-9]+)\. ]]; then
    echo "error: unable to determine Node version (got '${node_version}')"
    exit 1
  fi
  local major="${BASH_REMATCH[1]}"
  if [[ "${major}" -lt 20 ]]; then
    echo "error: Node 20+ required, found ${node_version}"
    exit 1
  fi
}

create_venv_if_missing() {
  local venv_dir="$1"
  if [[ -x "${venv_dir}/bin/python" ]]; then
    echo "venv exists: ${venv_dir}"
    return
  fi
  python3 -m venv "${venv_dir}"
  echo "created venv: ${venv_dir}"
}

install_python_service() {
  local service_dir="$1"
  local python_bin="${service_dir}/.venv/bin/python"
  "${python_bin}" -m pip install --upgrade pip >/dev/null
  "${python_bin}" -m pip install -e ".[dev]"
}

step "Checking required commands"
require_cmd python3
require_cmd node
require_cmd npm
check_node_version

step "Preparing Python virtual environments"
create_venv_if_missing "${REPO_ROOT}/services/ingest/.venv"
create_venv_if_missing "${REPO_ROOT}/services/api/.venv"

step "Installing ingest dependencies"
(
  cd "${REPO_ROOT}/services/ingest"
  install_python_service "${REPO_ROOT}/services/ingest"
)

if ! "${REPO_ROOT}/services/ingest/.venv/bin/bean-query" --version >/dev/null 2>&1; then
  echo "error: bean-query not available in services/ingest/.venv"
  echo "fix: cd services/ingest && source .venv/bin/activate && pip install -e '.[dev]'"
  exit 1
fi

step "Initializing and refreshing local analytics DB"
(
  cd "${REPO_ROOT}/services/ingest"
  "${REPO_ROOT}/services/ingest/.venv/bin/python" -m ingest.cli init-db
)

LEDGER_ENTRY="${BEANCOUNT_LEDGER_ENTRY:-${REPO_ROOT}/ledger/main.beancount}"
BUDGET_CONFIG="${BEANCOUNT_BUDGET_CONFIG:-}"
if [[ -z "${BUDGET_CONFIG}" ]]; then
  if [[ -f "${REPO_ROOT}/config/defaults/budget.json" ]]; then
    BUDGET_CONFIG="${REPO_ROOT}/config/defaults/budget.json"
  elif [[ -f "${REPO_ROOT}/planning/config/budget.json" ]]; then
    BUDGET_CONFIG="${REPO_ROOT}/planning/config/budget.json"
  fi
fi

if [[ -f "${LEDGER_ENTRY}" && -n "${BUDGET_CONFIG}" && -f "${BUDGET_CONFIG}" ]]; then
  step "Refreshing local analytics DB"
  (
    cd "${REPO_ROOT}/services/ingest"
    BEANCOUNT_LEDGER_ENTRY="${LEDGER_ENTRY}" \
    BEANCOUNT_BUDGET_CONFIG="${BUDGET_CONFIG}" \
      "${REPO_ROOT}/services/ingest/.venv/bin/python" -m ingest.cli refresh
  )
else
  step "Skipping initial analytics refresh"
  echo "ledger not found or budget config missing."
  echo "set BEANCOUNT_LEDGER_ENTRY and optionally BEANCOUNT_BUDGET_CONFIG, then run:"
  echo "  cd services/ingest && .venv/bin/python -m ingest.cli refresh"
fi

step "Installing API dependencies"
(
  cd "${REPO_ROOT}/services/api"
  install_python_service "${REPO_ROOT}/services/api"
)

if [[ "${FORCE_NPM_INSTALL}" -eq 1 || ! -d "${REPO_ROOT}/node_modules" ]]; then
  step "Installing Node workspace dependencies"
  (
    cd "${REPO_ROOT}"
    npm install
  )
else
  step "Node dependencies"
  echo "node_modules already exists (use --force-npm-install to reinstall)"
fi

echo
echo "Bootstrap complete."
echo "Next:"
echo "  Terminal 1: npm run run:api"
echo "  Terminal 2: npm run run:web"
echo "  Terminal 3: npm run run:mobile"
