#!/usr/bin/env bash
set -euo pipefail

cat <<'EOF'
Use three terminals to run the full stack.

Terminal 1 (API):
  npm run run:api

Terminal 2 (Web):
  npm run run:web

Terminal 3 (Mobile):
  npm run run:mobile

Optional API override (web/mobile):
  API_BASE_URL=http://localhost:8000 npm run run:web
  API_BASE_URL=http://localhost:8000 npm run run:mobile
EOF
