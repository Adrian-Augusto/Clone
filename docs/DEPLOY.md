# Implantação em VPS Linux (Ubuntu 22.04/24.04)

## O que contratar

O processamento é contínuo e usa CPU/disco. Recomendação mínima realista: **1 vCPU, 2 GB de RAM, 25 GB de disco** (≈ US$ 4–6/mês em provedores como Hetzner, Contabo, Oracle Cloud *Always Free* ARM, DigitalOcean).

- Camadas gratuitas de PaaS (Render/Railway/Fly gratuitos, Vercel, Heroku) costumam **hibernar**, limitar CPU/RAM, impedir processos longos ou proibir esse tipo de uso. Não presuma que funcionem para conversão de vídeo contínua.
- A Oracle Cloud *Always Free* (ARM, 4 vCPU/24 GB) é a opção gratuita mais viável, com a ressalva de disponibilidade e regras de conta do provedor. A imagem funciona em ARM.
- Os limites padrão de `.env.example` já são conservadores: 1 tarefa simultânea, arquivos de até 150 MB, 15 min de duração, arquivos apagados após 30 min.

## Instalação rápida

```bash
git clone <seu-repositório> videodl && cd videodl      # ou envie a pasta por scp/rsync
sudo bash scripts/install.sh
```

O script instala Docker, libera só SSH/80/443 no `ufw`, cria 2 GB de swap, gera `.env` com segredos aleatórios, sobe PostgreSQL + migração + API + worker + Nginx e espera a API ficar saudável.

## HTTPS (obrigatório em produção)

Aponte um registro DNS `A` do seu domínio para o IP da VPS e execute:

```bash
sudo bash scripts/enable-https.sh api.seudominio.com voce@email.com
```

Isso emite o certificado Let's Encrypt, ativa o bloco HTTPS do Nginx, redireciona HTTP→HTTPS e ajusta `PUBLIC_BASE_URL`. Renovação (cron semanal):

```
0 3 * * 1  cd /caminho/videodl && docker compose --profile tools run --rm certbot renew --quiet && docker compose exec nginx nginx -s reload
```


Em seguida, no app: **Configurações → Endereço da API** = `https://api.seudominio.com`, ou defina `EXPO_PUBLIC_API_URL` antes do build.

## Operação

| Tarefa | Comando |
|---|---|
| Ver status/saúde | `bash scripts/healthcheck.sh` |
| Logs | `docker compose logs -f api worker` |
| Atualizar código + yt-dlp | `bash scripts/update.sh` |
| Só atualizar o yt-dlp | `YTDLP_CACHEBUST=$(date +%s) docker compose build worker api && docker compose up -d` |
| Limpeza manual de emergência | `bash scripts/cleanup.sh 60` |
| Métricas (CPU/RAM/disco/fila) | Logs `recursos` do worker (a cada minuto) ou, de dentro do servidor: `docker compose exec api node -e "fetch('http://127.0.0.1:3000/health/metrics',{headers:{'x-metrics-token':process.env.METRICS_TOKEN}}).then(r=>r.text()).then(console.log)"` |

**Atualize o yt-dlp com frequência** (ideal: automatizar `scripts/update.sh` semanalmente via cron). Quando o TikTok/Instagram muda, versões antigas passam a falhar com `EXTRACTION_FAILED`.

## Variáveis importantes (`.env`)

| Variável | Para quê |
|---|---|
| `FILE_URL_SECRET` | Assina os links temporários (≥ 32 caracteres, não troque sem necessidade: invalida links ativos) |
| `PUBLIC_BASE_URL` | URL pública usada nos links de arquivo |
| `MAX_CONCURRENT_JOBS` | Tarefas simultâneas **por worker** (cada uma usa CPU/RAM) |
| `FILE_TTL_MINUTES` | Por quanto tempo o arquivo fica no servidor |
| `MIN_FREE_DISK_MB` | Abaixo disso, novos downloads são recusados |
| `WORKER_MEM_LIMIT`, `WORKER_CPUS` | Teto de recursos do worker (docker-compose) |

Para escalar: `docker compose up -d --scale worker=2` (cada worker respeita o limite próprio; a fila no PostgreSQL usa `FOR UPDATE SKIP LOCKED`, então não há tarefa duplicada). Com mais de um servidor de worker, use `STORAGE_DRIVER=s3`.

## Armazenamento S3

```
STORAGE_DRIVER=s3
S3_BUCKET=meu-bucket
S3_REGION=sa-east-1
S3_PREFIX=videos/
```

Use uma IAM *role* (ou `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`) com `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` apenas no prefixo. Adicione uma *lifecycle rule* de expiração de 1 dia no prefixo como rede de segurança. O processamento continua no disco local temporário; o arquivo final vai para o bucket e o app baixa por URL pré-assinada de 5 minutos.

## Backup

Só o PostgreSQL tem dados que valem backup (histórico de jobs, que é descartável). Os vídeos são temporários por desenho.

## Solução de problemas

- `API não ficou saudável`: `docker compose logs --tail=100 migrate api` (normalmente `.env` incompleto ou senha do banco diferente do volume antigo).
- Muitos `EXTRACTION_FAILED`: rode `scripts/update.sh`; se persistir, a plataforma pode estar bloqueando o IP do servidor (comum em IPs de datacenter, sobretudo no Instagram). Não há contorno implementado, por desenho.
- `SERVER_BUSY`: fila cheia ou disco abaixo de `MIN_FREE_DISK_MB`.
