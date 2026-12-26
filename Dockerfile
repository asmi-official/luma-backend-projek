# syntax=docker/dockerfile:1

# Image backend Luma untuk VPS (dibuat CI/CD, lihat .github/workflows dan docker-compose.yml):
#   docker build -t luma-backend .

# ---------------------------------------------------------------------------
# tahap 1: compile TypeScript ke dist/
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---------------------------------------------------------------------------
# tahap 2: image yang dijalankan
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim

# ffmpeg: video konten (gambar → video TikTok, sambung klip adegan, backsound); fonts-noto-core: font teks layar
# (NotoSans-Bold); tini: meneruskan sinyal stop ke node supaya worker berhenti rapi; wget: healthcheck
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core tini wget ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# dependensi dev ikut dipasang: migration (migrations/*.ts) dijalankan dengan ts-node (npm run migrate:prod)
COPY package.json package-lock.json tsconfig.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --include=dev

COPY --from=build /app/dist ./dist
COPY migrations ./migrations
# logo bank Virtual Account
COPY assets ./assets
# font gambar konten yang digambar AI lewat Luma MCP (SVG)
COPY assets/fonts /usr/share/fonts/truetype/luma
# dipakai deploy.sh untuk backup database sebelum migration
COPY deploy/pg-env.js ./deploy/pg-env.js

# files: hasil upload & konten AI, logs: log winston. Keduanya volume di docker-compose, dibuat milik user node
RUN mkdir -p files logs && chown -R node:node files logs
USER node

# versi yang dijalankan (tag rilis, atau dev-<commit>), dicatat di log saat start
ARG APP_VERSION=local
ENV NODE_ENV=production \
    DB_SYNC_ALTER=false \
    PORT=4000 \
    PATH_FILE_UPLOAD=files \
    TZ=Asia/Jakarta \
    APP_VERSION=${APP_VERSION}

EXPOSE 4000

# start-period panjang: koneksi database & worker dinyalakan dulu
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD wget -qO- "http://127.0.0.1:${PORT}/" >/dev/null || exit 1

ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/index.js"]
