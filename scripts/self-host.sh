#!/usr/bin/env bash
set -euo pipefail

# One-command Naksa Self-Hosted Docker launcher
# Usage: ./scripts/self-host.sh [sovereign]

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

COMPOSE_FILE="docker-compose.yml"
if [[ "${1:-}" == "sovereign" ]]; then
  COMPOSE_FILE="docker-compose.sovereign.yml"
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is not installed. Install Docker Desktop or Docker Engine first." >&2
  exit 1
fi

if [[ ! -f ".env" ]]; then
  echo "==> Generating .env with fresh 256-bit secrets..."
  JWT_SECRET="$(openssl rand -hex 32)"
  INTERNAL_SECRET="$(openssl rand -hex 32)"
  cat > .env <<EOF
NAKSA_ENV=production
NAKSA_PORT=8080
NAKSA_PUBLIC_WEB_URL=http://localhost:8080
NAKSA_COOKIE_SECURE=false
NAKSA_AIR_GAP_MODE=true
NAKSA_JWT_SECRET=${JWT_SECRET}
NAKSA_INTERNAL_SECRET=${INTERNAL_SECRET}
OLLAMA_BASE_URL=http://host.docker.internal:11434
EOF
  chmod 600 .env
  echo "==> Created .env (keep this file private; never commit it)."
fi

echo "==> Starting Naksa Self-Hosted (${COMPOSE_FILE})..."
docker compose -f "${COMPOSE_FILE}" up -d --build

PORT="$(grep -E '^NAKSA_PORT=' .env | tail -n1 | cut -d= -f2- || echo 8080)"
PORT="${PORT:-8080}"
echo ""
echo "================================================="
echo "Naksa Self-Hosted is starting up!"
echo "  Workspace  : http://localhost:${PORT}"
echo "  Whiteboard : http://localhost:${PORT}/whiteboard"
echo "  PDF Studio : http://localhost:${PORT}/media-studio"
echo "  Logs       : docker compose -f ${COMPOSE_FILE} logs -f"
echo "================================================="
