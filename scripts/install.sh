#!/usr/bin/env bash
# Instalação em VPS Ubuntu 22.04/24.04. Execute a partir da raiz do projeto: sudo bash scripts/install.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ $EUID -ne 0 ]]; then
  echo "Execute com sudo: sudo bash scripts/install.sh" >&2
  exit 1
fi

echo "==> Instalando Docker (se necessário)"
if ! command -v docker >/dev/null 2>&1; then
  apt-get update
  apt-get install -y ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi

echo "==> Firewall (ufw): liberando apenas SSH, HTTP e HTTPS"
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

echo "==> Swap de 2 GB (ajuda VPS pequenas durante conversões)"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if [[ ! -f .env ]]; then
  echo "==> Criando .env com segredos aleatórios"
  cp .env.example .env
  PG_PASS="$(openssl rand -hex 24)"
  FILE_SECRET="$(openssl rand -hex 32)"
  METRICS="$(openssl rand -hex 16)"
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PASS}|" .env
  sed -i "s|^FILE_URL_SECRET=.*|FILE_URL_SECRET=${FILE_SECRET}|" .env
  sed -i "s|^METRICS_TOKEN=.*|METRICS_TOKEN=${METRICS}|" .env
  read -r -p "Domínio público da API (ex.: api.seudominio.com) ou deixe vazio para usar o IP: " DOMAIN || true
  if [[ -n "${DOMAIN:-}" ]]; then
    sed -i "s|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=https://${DOMAIN}|" .env
  else
    IP="$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')"
    sed -i "s|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=http://${IP}|" .env
  fi
  chmod 600 .env
fi

echo "==> Construindo e iniciando os serviços"
docker compose up -d --build

echo "==> Aguardando a API ficar saudável"
for i in $(seq 1 40); do
  if docker compose exec -T api node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo "API saudável."
    docker compose ps
    echo
    echo "Próximos passos:"
    echo "  1) Aponte o DNS do seu domínio para este servidor."
    echo "  2) Ative o HTTPS: sudo bash scripts/enable-https.sh api.seudominio.com seu@email.com"
    echo "  3) No app, informe o endereço da API em Configurações."
    exit 0
  fi
  sleep 3
done
echo "A API não ficou saudável a tempo. Veja: docker compose logs --tail=100 api worker" >&2
exit 1
