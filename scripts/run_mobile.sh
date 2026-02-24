#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  cat <<'EOF'
Usage: ./scripts/run_mobile.sh [expo_args...]

Env:
  API_BASE_URL=http://localhost:8000
EOF
  exit 0
fi

if [[ ! -d "${REPO_ROOT}/node_modules" ]]; then
  echo "error: missing node_modules"
  echo "run: npm run setup"
  exit 1
fi

if [[ -n "${API_BASE_URL:-}" ]]; then
  export EXPO_PUBLIC_API_BASE_URL="${API_BASE_URL}"
fi

cd "${REPO_ROOT}"
exec npm run dev:mobile -- "$@"
