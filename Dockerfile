# syntax=docker/dockerfile:1
# ---------- build ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build
RUN npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*

# yt-dlp em um venv próprio. Mude YTDLP_CACHEBUST (ou use scripts/update.sh) para forçar a versão mais recente.
ARG YTDLP_CACHEBUST=1
RUN python3 -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
 && /opt/venv/bin/pip install --no-cache-dir --upgrade yt-dlp \
 && echo "yt-dlp instalado (cache: ${YTDLP_CACHEBUST})" \
 && yt-dlp --version && ffmpeg -version | head -1

WORKDIR /app/backend
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY backend/package.json ./
COPY backend/migrations ./migrations
COPY python /app/python
COPY web /app/web

# O usuário "node" (uid 1000) já existe na imagem. O volume de armazenamento precisa pertencer a ele.
RUN mkdir -p /app/storage && chown -R node:node /app/storage
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
