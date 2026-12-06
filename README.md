# Video Downloader — app Expo + API própria

Aplicativo Android/iOS (Expo) que analisa links de **TikTok** e **Instagram** (Reels e posts com vídeo) e baixa o vídeo **quando o acesso é público/permitido**, usando uma API própria (Node.js + PostgreSQL + yt-dlp + FFmpeg). Sem APIs comerciais de terceiros.

> Baixe apenas conteúdo que você tem permissão para usar. O sistema não contorna login, CAPTCHA, DRM nem bloqueios das plataformas, não armazena cookies/credenciais e não remove marcas d'água.

## Início rápido

- Desenvolvimento local: [docs/INSTALL.md](docs/INSTALL.md)
- Referência da API: [docs/API.md](docs/API.md)
- Produção em VPS (Docker + Nginx + HTTPS): [docs/DEPLOY.md](docs/DEPLOY.md)
- Segurança e limitações: [docs/SECURITY.md](docs/SECURITY.md)
- Especificação original do projeto: [docs/PROJETO.md](docs/PROJETO.md)

## Como funciona

```
App (Expo) ──HTTPS──▶ Nginx ──▶ API (Express) ──▶ PostgreSQL (fila, análises, jobs)
                                      ▲                   ▲
                                      │                   │ FOR UPDATE SKIP LOCKED
                                  Worker ── yt-dlp ── FFmpeg/FFprobe ── armazenamento (local | S3)
```

1. O app cola/detecta o link e chama `POST /analyze`; a API valida (lista de domínios, SSRF, redirecionamentos) e consulta o `yt-dlp` apenas por metadados.
2. O usuário escolhe a qualidade; `POST /download` cria um job (com deduplicação e limites).
3. O worker baixa, valida (assinatura, `ffprobe`, integridade), só recodifica quando preciso (HEVC/VP9 → H.264), gera miniatura e guarda com prazo de validade.
4. O app acompanha o progresso, baixa o arquivo por link temporário assinado, e permite abrir, salvar na galeria e compartilhar. O histórico fica no aparelho (sincronização opcional).

## Verificação feita neste repositório

- Backend: `npm run typecheck`, `npm test` (inclui FFmpeg real, `yt-dlp` real para compatibilidade de argumentos e PostgreSQL real) e *build*.
- Fluxo ponta a ponta com processos reais (migração → API → worker → download → arquivo → exclusão).
- App: `tsc` sem erros, *bundle* Metro/Hermes para Android e iOS, testes da lógica pura.
- Python: `python3 -m unittest discover -s python/tests`.

**Não verificado** (precisa do seu ambiente): downloads reais do TikTok/Instagram (o ambiente de desenvolvimento não tinha acesso a essas redes e o `yt-dlp` depende delas), execução do app em aparelho/emulador, `docker build`/`docker compose up` e emissão de certificado HTTPS.
