#!/usr/bin/env bash
set -euo pipefail

# 10-Second One-Command Naksa Self-Hosted Docker Launcher
# Works both inside a cloned repo AND standalone via:
#   curl -fsSL https://raw.githubusercontent.com/naksa-ink/naksa/main/scripts/self-host.sh | bash

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is not installed. Install Docker Desktop or Docker Engine first." >&2
  exit 1
fi

if [[ ! -f "docker-compose.yml" ]]; then
  if [[ -f "$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." 2>/dev/null && pwd)/docker-compose.yml" ]]; then
    cd "$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
  else
    mkdir -p naksa-selfhost
    cd naksa-selfhost
    echo "==> Downloading docker-compose.yml..."
    curl -fsSL https://raw.githubusercontent.com/naksa-ink/naksa/main/docker-compose.yml -o docker-compose.yml
  fi
fi

if [[ ! -f ".env" ]]; then
  echo "==> Generating .env with fresh 256-bit secrets..."
  JWT_SECRET="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
  INTERNAL_SECRET="$(openssl rand -hex 32 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(32))')"
  cat > .env <<ENVEOF
NAKSA_ENV=production
NAKSA_PORT=8080
NAKSA_PUBLIC_WEB_URL=http://localhost:8080
NAKSA_COOKIE_SECURE=false
NAKSA_AIR_GAP_MODE=true
NAKSA_JWT_SECRET=${JWT_SECRET}
NAKSA_INTERNAL_SECRET=${INTERNAL_SECRET}
OLLAMA_BASE_URL=http://host.docker.internal:11434
ENVEOF
  chmod 600 .env
fi

echo "==> Starting Naksa Self-Hosted..."
docker compose pull -q 2>/dev/null || true
docker compose up -d

PORT="$(grep -E '^NAKSA_PORT=' .env | tail -n1 | cut -d= -f2- || echo 8080)"
PORT="${PORT:-8080}"
echo ""
echo "================================================="
echo "Naksa Self-Hosted is running!"
echo "  Workspace  : http://localhost:${PORT}"
echo "  Whiteboard : http://localhost:${PORT}/whiteboard"
echo "  PDF Studio : http://localhost:${PORT}/media-studio"
echo "  Logs       : docker compose logs -f"
echo "================================================="
