#!/usr/bin/env bash
# Verifica a saúde dos serviços. Retorna 0 se tudo estiver OK.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
status=0

for svc in postgres api worker nginx; do
  state="$(docker compose ps --format '{{.Service}} {{.State}} {{.Health}}' "$svc" 2>/dev/null | head -1)"
  echo "$state"
  if [[ "$state" != *running* ]] || [[ "$state" == *unhealthy* ]]; then status=1; fi
done

if docker compose exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
  echo "api/ready: ok"
else
  echo "api/ready: FALHOU"; status=1
fi

docker compose exec -T worker python3 /app/python/maintenance.py check-tools || status=1
docker compose exec -T worker python3 /app/python/maintenance.py disk-report --dir /app/storage || true
exit $status
