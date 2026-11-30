#!/usr/bin/env bash
set -euo pipefail

# Build React frontend if dist/ does not exist
if [ ! -d "dist" ]; then
  npm install
  npm run build
fi

# Start FastAPI backend serving both /api/* and the built Vite frontend on port 3000
exec uvicorn backend.main:app --host 0.0.0.0 --port "${PORT:-3000}"
