#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
REPORT_DIR="${REPORT_DIR:-${REPO_ROOT}/reports/local}"

API_PYTHON="${REPO_ROOT}/services/api/.venv/bin/python"
INGEST_PYTHON="${REPO_ROOT}/services/ingest/.venv/bin/python"
E2E_PYTHON="${REPO_ROOT}/.venv-e2e/bin/python"

if [[ ! -x "${API_PYTHON}" ]]; then
  echo "error: missing ${API_PYTHON}"
  echo "setup: npm run setup"
  exit 1
fi

if [[ ! -x "${INGEST_PYTHON}" ]]; then
  echo "error: missing ${INGEST_PYTHON}"
  echo "setup: npm run setup"
  exit 1
fi

if [[ ! -x "${E2E_PYTHON}" ]]; then
  echo "error: missing ${E2E_PYTHON}"
  echo "setup: npm run setup:e2e"
  exit 1
fi

if ! "${API_PYTHON}" -c "import pytest, pytest_cov" >/dev/null 2>&1; then
  echo "error: API test environment is missing pytest-cov"
  echo "setup: cd services/api && .venv/bin/python -m pip install -e '.[dev]'"
  exit 1
fi

if ! "${INGEST_PYTHON}" -c "import pytest, pytest_cov" >/dev/null 2>&1; then
  echo "error: ingest test environment is missing pytest-cov"
  echo "setup: cd services/ingest && .venv/bin/python -m pip install -e '.[dev]'"
  exit 1
fi

if ! "${E2E_PYTHON}" -c "import yaml" >/dev/null 2>&1; then
  echo "error: e2e environment is missing PyYAML"
  echo "setup: npm run setup:e2e"
  exit 1
fi

mkdir -p "${REPORT_DIR}"

cd "${REPO_ROOT}"

echo "Running API tests with coverage..."
"${API_PYTHON}" -m pytest services/api/tests \
  --cov=app \
  --cov-report=xml:"${REPORT_DIR}/api-coverage.xml" \
  --junitxml="${REPORT_DIR}/api-junit.xml"

echo "Running ingest tests with coverage..."
"${INGEST_PYTHON}" -m pytest services/ingest/tests \
  --cov=ingest \
  --cov-report=xml:"${REPORT_DIR}/ingest-coverage.xml" \
  --junitxml="${REPORT_DIR}/ingest-junit.xml"

echo "Running E2E flows..."
./scripts/test_e2e.sh -m e2e --junitxml "${REPORT_DIR}/e2e-junit.xml"

echo "Generating unified test report..."
"${E2E_PYTHON}" scripts/ci/generate_test_report.py \
  --api-coverage "${REPORT_DIR}/api-coverage.xml" \
  --ingest-coverage "${REPORT_DIR}/ingest-coverage.xml" \
  --api-junit "${REPORT_DIR}/api-junit.xml" \
  --ingest-junit "${REPORT_DIR}/ingest-junit.xml" \
  --e2e-junit "${REPORT_DIR}/e2e-junit.xml" \
  --flow-map config/testing/user_flows.yaml \
  --out-md "${REPORT_DIR}/ci-test-report.md" \
  --out-json "${REPORT_DIR}/ci-test-report.json"

echo "Done."
echo "Report: ${REPORT_DIR}/ci-test-report.md"
echo "JSON:   ${REPORT_DIR}/ci-test-report.json"
