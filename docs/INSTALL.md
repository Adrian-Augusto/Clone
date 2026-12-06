# Instalação para desenvolvimento

## Requisitos

- Node.js 22+ e npm
- PostgreSQL 14+ (ou Docker)
- FFmpeg e FFprobe no PATH
- yt-dlp no PATH (`pip install -U yt-dlp`)
- Python 3.10+ (só para os utilitários de manutenção)
- Celular com Expo Go **ou** emulador Android/iOS

## 1. Backend

```bash
cd backend
npm install
cp .env.example .env     # edite: DATABASE_URL e FILE_URL_SECRET (>= 32 caracteres)
```

Gere o segredo das URLs temporárias com `openssl rand -hex 32`.

Banco de dados (exemplo com Docker):

```bash
docker run -d --name videodl-pg -e POSTGRES_USER=videodl -e POSTGRES_PASSWORD=videodl \
  -e POSTGRES_DB=videodl -p 5432:5432 postgres:16-alpine
```

Migrações e execução (dois processos: API e worker):

```bash
npm run migrate:dev
npm run dev            # terminal 1 — API em http://localhost:3000
npm run dev:worker     # terminal 2 — worker que baixa e processa
```

O `.env` precisa ser exportado no shell (ex.: `set -a; source .env; set +a`) ou use `node --env-file=.env`.
Verifique: `curl http://localhost:3000/health/ready`.

### Testes

```bash
npm run typecheck
npm test
```

O teste `pgRepository.test.ts` sobe um PostgreSQL de verdade (pacote `embedded-postgres`). O PostgreSQL **não roda como root**; em containers rodando como root o teste é ignorado automaticamente.

Utilitários Python: `python3 -m unittest discover -s python/tests -v`.

## 2. Aplicativo (Expo)

```bash
cd mobile
npm install
cp .env.example .env     # EXPO_PUBLIC_API_URL=http://IP_DO_SEU_COMPUTADOR:3000
npx expo start
```

- Em **dispositivo físico**, use o IP do computador na rede (não `localhost`). Como o servidor local usa HTTP, o Android 9+ e o iOS bloqueiam HTTP puro em builds de produção; no Expo Go de desenvolvimento funciona. Em produção use HTTPS (veja `DEPLOY.md`).
- O endereço também pode ser alterado dentro do app em **Configurações → Endereço da API**.
- Salvar na galeria e compartilhar exigem um dispositivo real (ou emulador com Play Services/galeria). O Expo Go limita o acesso total à galeria no Android; para testar essa parte com fidelidade use um *development build* (`npx expo run:android` / `npx expo run:ios`).

Testes da lógica: `npm test` · Tipos: `npm run typecheck`.

## 3. Build de produção do app

```bash
npm install -g eas-cli
eas build --platform android   # ou ios
```

Troque `com.example.videodownloader` em `app.json` pelo seu identificador antes de publicar.

## Estrutura

```
mobile/    app Expo (app/, components/, hooks/, services/, types/, assets/)
backend/   API Node.js (src/controllers, routes... ver abaixo)
python/    utilitários de manutenção
scripts/   instalação, atualização, HTTPS, health check
nginx/     proxy reverso
storage/   armazenamento temporário local (montado como volume)
docs/      esta documentação
```

Em `backend/src`: `config` (variáveis), `controllers`, `middlewares` (limites, validação de dispositivo, erros), `platforms` (resolvers TikTok/Instagram), `services` (yt-dlp, FFmpeg, jobs, limpeza), `storage` (local/S3), `workers` (fila), `utils` (SSRF, execução segura, assinatura).
