#!/usr/bin/env bash
# Atualiza o código (se for um repositório git) e força a versão mais recente do yt-dlp.
# Uso: bash scripts/update.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ -d .git ]]; then
  echo "==> git pull"
  git pull --ff-only
fi

echo "==> Reconstruindo a imagem com o yt-dlp mais recente"
YTDLP_CACHEBUST="$(date +%s)" docker compose build --pull

echo "==> Aplicando migrações e reiniciando"
docker compose up -d --remove-orphans

echo "==> Versões"
docker compose exec -T worker yt-dlp --version
bash scripts/healthcheck.sh
