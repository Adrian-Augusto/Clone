# API REST

Base: `https://SEU_DOMINIO/api/v1/media`. Todas as respostas são JSON, exceto os arquivos.

## Identificação do dispositivo

Os endpoints (exceto arquivo/miniatura) exigem o cabeçalho `X-Device-Id`: um identificador anônimo gerado pelo app (16–64 caracteres `A-Za-z0-9-`). **Não é credencial**: serve apenas para separar histórico e aplicar limites por aparelho. Um dispositivo nunca enxerga análises ou jobs de outro.

## Contas (versão web)

Todas as rotas ficam em `/api/v1`. Requisições que alteram dados precisam do cabeçalho `Origin` do site. A sessão vai em cookie `HttpOnly`.

| Rota | Descrição |
|---|---|
| `POST /auth/register` `{email, password}` | Cria a conta e já abre a sessão (201). |
| `POST /auth/login` `{email, password}` | Abre a sessão. Erros: `INVALID_CREDENTIALS`, `RATE_LIMITED`. |
| `POST /auth/logout` | Encerra a sessão atual. |
| `POST /auth/logout-all` | Encerra todas as sessões da conta. |
| `POST /auth/password` `{current, next}` | Troca a senha e derruba as outras sessões. |
| `GET /auth/me` | `{user:{email,plan,proUntil?}, usage:{used,limit,resetsAt}}`. `limit: null` = Pro. |
| `GET /media/quota` | Cota do dono atual (conta ou aparelho). |
| `GET /billing/status` | `{enabled}`: se a assinatura está configurada. |
| `POST /billing/subscribe` | Cria a assinatura de R$ 5,90 por mês no Mercado Pago e devolve `{url}`. |
| `POST /billing/refresh` | Consulta o Mercado Pago e atualiza o plano. |
| `POST /billing/cancel` | Cancela; o Pro vale até o fim do período pago. |
| `POST /billing/webhook` | Notificações do Mercado Pago (`subscription_preapproval`, `subscription_authorized_payment`). |

Erro novo: `DAILY_LIMIT_REACHED` (429) quando acabam os downloads grátis do dia.

## Erros

```json
{ "error": { "code": "CONTENT_PRIVATE", "message": "Este conteúdo é privado e não pode ser baixado sem autorização." } }
```

`message` é sempre amigável e pronta para exibição; detalhes técnicos ficam só nos logs do servidor.

| code | HTTP | Significado |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Corpo/cabeçalho inválido |
| `INVALID_URL` | 400 | Texto não é uma URL de vídeo válida |
| `UNSUPPORTED_PLATFORM` | 400 | Domínio fora da lista (somente TikTok e Instagram) |
| `BLOCKED_URL` | 400 | Endereço interno/IP/porta/credenciais (proteção SSRF) |
| `INVALID_QUALITY` | 400 | Formato/qualidade não oferecidos pela análise |
| `FORBIDDEN` | 403 | Link temporário de arquivo inválido ou adulterado |
| `ANALYSIS_NOT_FOUND` / `JOB_NOT_FOUND` | 404 | Não existe (ou pertence a outro dispositivo) |
| `JOB_NOT_READY` | 409 | Arquivo ainda não pronto |
| `ANALYSIS_EXPIRED` / `FILE_EXPIRED` | 410 | Expirou |
| `FILE_TOO_LARGE` / `DURATION_TOO_LONG` | 413 | Acima dos limites configurados |
| `FILE_CORRUPTED` | 422 | Arquivo gerado não passou na validação |
| `TOO_MANY_JOBS` / `RATE_LIMITED` | 429 | Muitas tarefas ativas / limite de requisições |
| `EXTRACTION_FAILED` | 502 | Falha ao obter o vídeo (plataforma bloqueou, mudou, etc.) |
| `SERVER_BUSY` | 503 | Fila cheia, pouco disco ou análises simultâneas no limite |
| `TIMEOUT` | 504 | Operação excedeu o tempo |

Conteúdo privado, removido, que exige login ou longo demais **não** é erro HTTP na análise: volta `200` com `available: false` e `reason` (veja abaixo).

---

## POST /analyze

```json
{ "url": "https://www.tiktok.com/@usuario/video/7234567890123456789" }
```

Aceita links de vídeo do TikTok (`/@user/video/ID`, `vm.tiktok.com`, `vt.tiktok.com`, `/t/...`), Instagram Reels, posts com vídeo (`/reel/`, `/reels/`, `/p/`, `/tv/`, links `/share/`). Links curtos têm os redirecionamentos seguidos e revalidados passo a passo. Stories do Instagram são reconhecidos mas recusados (`LOGIN_REQUIRED`), porque exigem sessão autenticada que este sistema não armazena nem simula.

Resposta `200`:

```json
{
  "analysisId": "b0b0e5a2-…",
  "platform": "tiktok",
  "available": true,
  "video": { "title": "…", "uploader": "…", "durationSeconds": 12, "thumbnailUrl": "https://…", "width": 720, "height": 1280 },
  "qualities": [
    { "id": "best",  "label": "Melhor disponível", "height": 1280, "width": 720, "fps": 30, "sizeBytes": 910000, "sizeIsApproximate": true },
    { "id": "1280p", "label": "720×1280",          "height": 1280, "width": 720, "fps": 30, "sizeBytes": 910000, "sizeIsApproximate": true }
  ],
  "formats": ["mp4"],
  "expiresAt": "2026-12-06T23:30:00.000Z"
}
```

Campos que a plataforma não informou **são omitidos** (nunca estimados). `qualities[].id` é o valor a enviar em `/download`; `label` mostra as dimensões reais.

Indisponível:

```json
{ "analysisId": "…", "platform": "instagram", "available": false,
  "reason": { "code": "CONTENT_PRIVATE", "message": "Este conteúdo é privado …" },
  "qualities": [], "formats": [], "expiresAt": "…" }
```

## POST /download

```json
{ "analysisId": "…", "format": "mp4", "quality": "best" }
```

- `202` — job criado (`status: "queued"`).
- `200` com `"deduplicated": true` — já existe job idêntico ativo (mesmo dispositivo, link, formato e qualidade) e ele é devolvido.
- Recusas: `TOO_MANY_JOBS` (limite de ativos por dispositivo), `FILE_TOO_LARGE` (tamanho estimado acima do limite), `SERVER_BUSY`.

## GET /jobs/:id

```json
{
  "id": "…", "analysisId": "…", "status": "completed", "progress": 100,
  "platform": "tiktok", "format": "mp4", "quality": "best", "title": "…",
  "file": {
    "name": "Titulo do video.mp4", "sizeBytes": 32991, "durationSeconds": 2.0,
    "width": 320, "height": 240, "codec": "h264",
    "downloadUrl": "https://…/jobs/ID/file?exp=…&sig=…",
    "thumbnailUrl": "https://…/jobs/ID/thumbnail?exp=…&sig=…",
    "urlExpiresAt": "…", "expiresAt": "…"
  },
  "createdAt": "…", "finishedAt": "…"
}
```

`status`: `queued` → `processing` (`stage`: `downloading`/`processing`/`finalizing`) → `completed` | `failed` (com `error`) | `canceled` | `expired`. Os links em `file` são gerados a cada consulta e valem 15 minutos.

## GET /jobs

Lista os jobs do dispositivo (mais recentes primeiro, até 50): `{ "jobs": [ … ] }`. Usado para o histórico sincronizado opcional.

## GET /jobs/:id/file  e  /jobs/:id/thumbnail

Sem `X-Device-Id`: a autorização é o link assinado (`exp` + `sig`, HMAC-SHA256 do id, tipo e validade). Link vencido, adulterado ou trocado de tipo → `403 FORBIDDEN`.

- Driver local: transmissão em *streaming* com suporte a `Range` (`206`/`416`), `Content-Disposition: attachment` com nome sanitizado, `X-Content-Type-Options: nosniff`.
- Driver S3: `302` para uma URL pré-assinada de 5 minutos (a API não faz proxy do arquivo).

## DELETE /jobs/:id

- Job na fila: cancelado na hora (`202`).
- Job em andamento: cancelamento solicitado (`202`); o worker interrompe o `yt-dlp`/`ffmpeg` (inclusive processos filhos), apaga os temporários e marca `canceled`.
- Job concluído/falho: arquivos apagados imediatamente e job marcado `expired` (`200`).

## Saúde

- `GET /health` — vivo.
- `GET /health/ready` — banco OK e disco acima do mínimo (`503` caso contrário).
- `GET /health/metrics` — CPU, RAM, disco e fila; exige `X-Metrics-Token` igual a `METRICS_TOKEN` (desativado se vazio) e é bloqueado no Nginx.

## Limites e configuração

Todos por variável de ambiente (veja `backend/.env.example`): tamanho (`MAX_FILE_SIZE_MB`), duração, tarefas simultâneas por worker, tarefas ativas por dispositivo, timeouts, janela e quantidade de requisições (geral, análise, download), TTL de arquivos e análises.
