#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

SOURCE_ROOT="${SOURCE_ROOT:-${REPO_ROOT}}"
LEDGER_TARGET="${LEDGER_TARGET:-${REPO_ROOT}/../beancount-ledger}"
APP_TARGET="${APP_TARGET:-${REPO_ROOT}/../financial-app}"
SOURCE_BRANCH="${SOURCE_BRANCH:-}"
MODE="${MODE:-filter-repo}"

LEDGER_COMMIT_MSG="${LEDGER_COMMIT_MSG:-Import snapshot split from beancount source}"
APP_COMMIT_MSG="${APP_COMMIT_MSG:-Import snapshot split from beancount source}"

usage() {
  cat <<'EOF'
Usage: ./scripts/split_repos.sh [options]

Options:
  --mode MODE               filter-repo or snapshot (default: filter-repo)
  --source-root PATH        source directory to split (default: current repo root)
  --ledger-target PATH      target git repo for ledger split
  --app-target PATH         target git repo for app split
  --source-branch BRANCH    source branch for filter-repo mode (default: current branch)
  -h, --help                show this help text

Env overrides:
  MODE, SOURCE_ROOT, LEDGER_TARGET, APP_TARGET, SOURCE_BRANCH

Notes:
  - If MODE=filter-repo but SOURCE_ROOT is not a git worktree, the script
    automatically falls back to MODE=snapshot.
  - Snapshot mode copies selected paths from SOURCE_ROOT into existing target
    repos and commits the result.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      MODE="$2"
      shift 2
      ;;
    --source-root)
      SOURCE_ROOT="$2"
      shift 2
      ;;
    --ledger-target)
      LEDGER_TARGET="$2"
      shift 2
      ;;
    --app-target)
      APP_TARGET="$2"
      shift 2
      ;;
    --source-branch)
      SOURCE_BRANCH="$2"
      shift 2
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

if [[ "${MODE}" != "filter-repo" && "${MODE}" != "snapshot" ]]; then
  echo "error: --mode must be either 'filter-repo' or 'snapshot'"
  exit 1
fi

require_cmd() {
  local cmd="$1"
  if ! command -v "${cmd}" >/dev/null 2>&1; then
    echo "error: missing required command '${cmd}'"
    exit 1
  fi
}

is_git_worktree() {
  local dir="$1"
  git -C "${dir}" rev-parse --is-inside-work-tree >/dev/null 2>&1
}

require_clean_target() {
  local target="$1"
  if ! is_git_worktree "${target}"; then
    echo "error: target is not a git worktree: ${target}"
    exit 1
  fi
  if [[ -n "$(git -C "${target}" status --porcelain)" ]]; then
    echo "error: target repo has uncommitted changes: ${target}"
    echo "fix: commit/stash changes first."
    exit 1
  fi
}

copy_selected_paths() {
  local source_root="$1"
  local destination="$2"
  shift 2
  local selected_paths=("$@")

  mkdir -p "${destination}"
  for rel_path in "${selected_paths[@]}"; do
    local src_path="${source_root}/${rel_path}"
    local dst_path="${destination}/${rel_path}"
    if [[ -d "${src_path}" ]]; then
      mkdir -p "${dst_path}"
      cp -R "${src_path}/." "${dst_path}/"
    elif [[ -f "${src_path}" ]]; then
      mkdir -p "$(dirname "${dst_path}")"
      cp "${src_path}" "${dst_path}"
    else
      echo "warning: source path not found, skipping: ${rel_path}"
    fi
  done
}

clear_worktree_except_git() {
  local target="$1"
  find "${target}" -mindepth 1 -maxdepth 1 ! -name ".git" -exec rm -rf {} +
}

copy_stage_to_target() {
  local stage_dir="$1"
  local target="$2"

  clear_worktree_except_git "${target}"
  copy_selected_paths "${stage_dir}" "${target}" "."
}

commit_if_changed() {
  local target="$1"
  local message="$2"

  (
    cd "${target}"
    git add -A
    if git diff --cached --quiet; then
      echo "No changes to commit in ${target}"
      return
    fi
    git commit -m "${message}" >/dev/null
    echo "Committed in ${target}: $(git rev-parse --short HEAD)"
  )
}

prepare_filter_stage() {
  local source_root="$1"
  local source_branch="$2"
  local stage_dir="$3"
  shift 3
  local selected_paths=("$@")

  local temp_repo
  temp_repo="$(mktemp -d)"
  git clone --no-local --branch "${source_branch}" "${source_root}" "${temp_repo}" >/dev/null

  local filter_repo_cmd=()
  if command -v git-filter-repo >/dev/null 2>&1; then
    filter_repo_cmd=(git-filter-repo)
  elif git -C "${source_root}" filter-repo --help >/dev/null 2>&1; then
    filter_repo_cmd=(git filter-repo)
  else
    rm -rf "${temp_repo}"
    echo "error: git-filter-repo is required for MODE=filter-repo"
    exit 1
  fi

  local filter_args=()
  local path
  for path in "${selected_paths[@]}"; do
    filter_args+=(--path "${path}")
  done

  (
    cd "${temp_repo}"
    "${filter_repo_cmd[@]}" --force "${filter_args[@]}" >/dev/null
  )

  mkdir -p "${stage_dir}"
  copy_selected_paths "${temp_repo}" "${stage_dir}" "."
  rm -rf "${temp_repo}"
}

prepare_snapshot_stage() {
  local source_root="$1"
  local stage_dir="$2"
  shift 2
  local selected_paths=("$@")

  mkdir -p "${stage_dir}"
  copy_selected_paths "${source_root}" "${stage_dir}" "${selected_paths[@]}"
}

require_cmd git

if [[ ! -d "${SOURCE_ROOT}" ]]; then
  echo "error: source root does not exist: ${SOURCE_ROOT}"
  exit 1
fi

if [[ "${MODE}" == "filter-repo" ]] && ! is_git_worktree "${SOURCE_ROOT}"; then
  echo "warning: '${SOURCE_ROOT}' is not a git worktree; falling back to snapshot mode."
  MODE="snapshot"
fi

require_clean_target "${LEDGER_TARGET}"
require_clean_target "${APP_TARGET}"

LEDGER_PATHS=(
  .gitignore
  README.md
  ledger
  data/bank
  data/market
  scripts/import_cibc_credit_csv.py
  scripts/import_rbc_westjet_csv.py
  scripts/import_td_chequing_csv.py
  scripts/import_market_csv_to_beancount.py
  scripts/fetch_market_prices.py
  scripts/compare_vs_sp500.py
  scripts/compare_twr_vs_sp500.py
  scripts/report_zero_balance_accounts.py
  scripts/income_statement.py
)

APP_PATHS=(
  .gitignore
  README.md
  package.json
  package-lock.json
  tsconfig.base.json
  apps
  packages
  services
  docs
  config/defaults
  examples/seed-ledger
  scripts/bootstrap.sh
  scripts/run_all.sh
  scripts/run_api.sh
  scripts/run_web.sh
  scripts/run_mobile.sh
  scripts/test_api.sh
  scripts/test_ingest.sh
  scripts/split_repos.sh
)

if [[ "${MODE}" == "filter-repo" ]]; then
  if [[ -z "${SOURCE_BRANCH}" ]]; then
    SOURCE_BRANCH="$(git -C "${SOURCE_ROOT}" rev-parse --abbrev-ref HEAD)"
  fi
else
  SOURCE_BRANCH=""
fi

TMP_ROOT="$(mktemp -d)"
trap 'rm -rf "${TMP_ROOT}"' EXIT

LEDGER_STAGE="${TMP_ROOT}/ledger-stage"
APP_STAGE="${TMP_ROOT}/app-stage"

if [[ "${MODE}" == "filter-repo" ]]; then
  echo "Preparing ledger stage from git history (${SOURCE_BRANCH})..."
  prepare_filter_stage "${SOURCE_ROOT}" "${SOURCE_BRANCH}" "${LEDGER_STAGE}" "${LEDGER_PATHS[@]}"
  echo "Preparing app stage from git history (${SOURCE_BRANCH})..."
  prepare_filter_stage "${SOURCE_ROOT}" "${SOURCE_BRANCH}" "${APP_STAGE}" "${APP_PATHS[@]}"
else
  echo "Preparing ledger stage from snapshot..."
  prepare_snapshot_stage "${SOURCE_ROOT}" "${LEDGER_STAGE}" "${LEDGER_PATHS[@]}"
  echo "Preparing app stage from snapshot..."
  prepare_snapshot_stage "${SOURCE_ROOT}" "${APP_STAGE}" "${APP_PATHS[@]}"
fi

echo "Replacing contents in ${LEDGER_TARGET}..."
copy_stage_to_target "${LEDGER_STAGE}" "${LEDGER_TARGET}"
if [[ -d "${LEDGER_TARGET}/scripts" ]]; then
  find "${LEDGER_TARGET}/scripts" -type f -name "*.sh" -exec chmod +x {} +
fi

echo "Replacing contents in ${APP_TARGET}..."
copy_stage_to_target "${APP_STAGE}" "${APP_TARGET}"
if [[ -d "${APP_TARGET}/scripts" ]]; then
  find "${APP_TARGET}/scripts" -type f -name "*.sh" -exec chmod +x {} +
fi

commit_if_changed "${LEDGER_TARGET}" "${LEDGER_COMMIT_MSG}"
commit_if_changed "${APP_TARGET}" "${APP_COMMIT_MSG}"

echo
echo "Split complete."
echo "Mode: ${MODE}"
echo "Source root: ${SOURCE_ROOT}"
echo "Ledger repo: ${LEDGER_TARGET} (HEAD $(git -C "${LEDGER_TARGET}" rev-parse --short HEAD))"
echo "App repo: ${APP_TARGET} (HEAD $(git -C "${APP_TARGET}" rev-parse --short HEAD))"
echo
echo "No remotes were pushed."
