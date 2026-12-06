#!/usr/bin/env bash
# Limpeza manual de arquivos antigos (o worker já faz isso automaticamente; use em emergências).
# Uso: bash scripts/cleanup.sh [minutos]   (padrão: 120)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
docker compose exec -T worker python3 /app/python/maintenance.py purge-old --dir /app/storage --max-age-minutes "${1:-120}"
