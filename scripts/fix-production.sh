#!/usr/bin/env bash
# Run ON THE EC2 SERVER inside ~/Frosty-Saas after git pull.
# Dedicated instance — standard ports (3000/8000/8001).
set -euo pipefail

cd "$(dirname "$0")/.."
echo "=== Frosty-Saas production deploy (frostyagent.com) ==="

# Always include prod override — publishes host ports + loads .env.production
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

BACKEND_PORT=8000
LANGGRAPH_PORT=8001
FRONTEND_PORT=3000
# Langgraph with --workers 2 can take 60–90s to import on a small EC2.
MAX_WAIT_SECS="${HEALTH_WAIT_SECS:-120}"
POLL_SECS=5

wait_for_http() {
  local name="$1"
  local url="$2"
  local elapsed=0
  echo "Waiting for ${name} at ${url} (up to ${MAX_WAIT_SECS}s)..."
  while [ "$elapsed" -lt "$MAX_WAIT_SECS" ]; do
    if curl -sf --max-time 5 "$url" >/dev/null 2>&1; then
      echo "OK: ${name} ready after ${elapsed}s"
      return 0
    fi
    sleep "$POLL_SECS"
    elapsed=$((elapsed + POLL_SECS))
    echo "  … still waiting (${elapsed}s)"
  done
  echo "FAIL: ${name} not healthy after ${MAX_WAIT_SECS}s"
  return 1
}

# ── 1. Start containers (with host port bindings from docker-compose.prod.yml) ──
echo "Starting backend + langgraph + frontend + redis + celery..."
"${COMPOSE[@]}" up -d backend langgraph frontend redis celery_worker

echo "Container status:"
"${COMPOSE[@]}" ps

# ── 2. Wait until apps actually accept traffic (not just "docker Up") ──
BACKEND_OK=0
LANGGRAPH_OK=0

if wait_for_http "backend" "http://127.0.0.1:${BACKEND_PORT}/health"; then
  BACKEND_OK=1
else
  echo "      docker compose logs backend --tail 80"
  "${COMPOSE[@]}" logs backend --tail 80 2>/dev/null || true
fi

if wait_for_http "langgraph" "http://127.0.0.1:${LANGGRAPH_PORT}/health"; then
  LANGGRAPH_OK=1
else
  echo "      docker compose logs langgraph --tail 80"
  "${COMPOSE[@]}" logs langgraph --tail 80 2>/dev/null || true
fi

if [ "$BACKEND_OK" -ne 1 ] || [ "$LANGGRAPH_OK" -ne 1 ]; then
  echo "ERROR: services not healthy — aborting nginx reload / public checks"
  exit 1
fi

# ── 3. Install nginx config (self-contained — no snippets needed) ──
sudo cp frostyagent.com.nginx /etc/nginx/sites-available/frostyagent.com
sudo ln -sf /etc/nginx/sites-available/frostyagent.com /etc/nginx/sites-enabled/frostyagent.com

echo "Testing nginx..."
sudo nginx -t
sudo systemctl reload nginx
echo "Nginx reloaded."

# ── 4. Public checks (retry briefly — TLS/nginx can lag one tick) ──
echo ""
echo "=== Public checks ==="
PUBLIC_OK=1
for i in 1 2 3 4 5 6; do
  CODE_BOT=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
    "https://frostyagent.com/bot-api/health" || echo "000")
  CODE_API=$(curl -s -o /dev/null -w "%{http_code}" --max-time 10 \
    "https://frostyagent.com/api/health" || echo "000")
  echo "  attempt $i: bot-api=${CODE_BOT} api=${CODE_API}"
  if [ "$CODE_BOT" = "200" ] && [ "$CODE_API" = "200" ]; then
    PUBLIC_OK=0
    break
  fi
  sleep 5
done

if [ "$PUBLIC_OK" -ne 0 ]; then
  echo "  bot-api / api health FAILED (got non-200 after retries)"
  exit 1
fi
echo "  Public health OK"

echo ""
echo "=== CORS check (bot-api must return single Access-Control-Allow-Origin) ==="
CORS_HEADERS=$(curl -sI -H "Origin: http://localhost:5173" -X OPTIONS \
  "https://frostyagent.com/bot-api/tenant/bot-config" 2>/dev/null | grep -i access-control-allow-origin || true)
CORS_COUNT=$(echo "$CORS_HEADERS" | grep -c . || true)
if [ "${CORS_COUNT:-0}" -eq 1 ] && echo "$CORS_HEADERS" | grep -qi '\*'; then
  echo "  OK: $(echo "$CORS_HEADERS" | tr -d '\r')"
elif [ "${CORS_COUNT:-0}" -gt 1 ]; then
  echo "  FAIL: duplicate Access-Control-Allow-Origin (nginx + app both set CORS):"
  echo "$CORS_HEADERS" | sed 's/^/    /'
else
  echo "  WARN: unexpected CORS: ${CORS_HEADERS:-none}"
fi

echo ""
echo "Done. Frosty-Saas is live at https://frostyagent.com"
