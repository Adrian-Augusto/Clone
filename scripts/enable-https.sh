#!/usr/bin/env bash
# Emite o certificado Let's Encrypt e ativa HTTPS no Nginx.
# Uso: sudo bash scripts/enable-https.sh api.seudominio.com seu@email.com
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DOMAIN="${1:-}"
EMAIL="${2:-}"
if [[ -z "$DOMAIN" || -z "$EMAIL" ]]; then
  echo "Uso: $0 <dominio> <email | ->   (use - para registrar sem e-mail)" >&2
  exit 1
fi
EMAIL_ARGS=(--email "$EMAIL")
if [[ "$EMAIL" == "-" ]]; then EMAIL_ARGS=(--register-unsafely-without-email); fi
if [[ ! "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Domínio inválido." >&2
  exit 1
fi

docker compose up -d nginx
docker compose --profile tools run --rm certbot certonly --webroot -w /var/www/certbot \
  -d "$DOMAIN" "${EMAIL_ARGS[@]}" --agree-tos --no-eff-email --non-interactive

sed "s|__DOMAIN__|${DOMAIN}|g" nginx/ssl/https-server.tpl > nginx/ssl/https-server.inc
cp nginx/ssl/redirect.tpl nginx/ssl/redirect.inc
sed -i "s|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=https://${DOMAIN}|" .env
docker compose up -d api worker
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload
echo "HTTPS ativo em https://${DOMAIN}"
echo "Renovação: adicione ao cron:  0 3 * * 1  cd $ROOT && docker compose --profile tools run --rm certbot renew --quiet && docker compose exec nginx nginx -s reload"
