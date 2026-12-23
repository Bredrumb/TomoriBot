FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS base

WORKDIR /app

RUN apk --no-cache upgrade && \
    apk add --no-cache \
    ca-certificates \
    tzdata \
    curl \
    ffmpeg \
    postgresql-client

RUN addgroup -g 1001 -S tomori && \
    adduser -S tomori -u 1001 -G tomori

RUN mkdir -p /app/backups /app/logs /app/data && \
    chown -R tomori:tomori /app

USER tomori

# Manifests and patches copy before src/ so dependency installs stay cached across code edits.
COPY --chown=tomori:tomori package.json ./
COPY --chown=tomori:tomori tsconfig.json ./
COPY --chown=tomori:tomori bun.lock* ./
COPY --chown=tomori:tomori patches/ ./patches/
# Workspace manifests are required for --frozen-lockfile resolution; their dev-only deps are
# pruned by --production below.
COPY --chown=tomori:tomori apps/docs/package.json ./apps/docs/package.json

# ffmpeg-static skips downloading its own unpatched build only if this is set before the install.
ENV FFMPEG_BIN=/usr/bin/ffmpeg
RUN bun install --frozen-lockfile --production

# Alpine ships no system fonts, so satori and resvg load bundled buffers from here
# (see assets/fonts/README.md).
COPY --chown=tomori:tomori assets/fonts/ ./assets/fonts/
# The asset installer and every file it imports copy ahead of src/ so code edits keep the download cached.
COPY --chown=tomori:tomori assets.manifest.json ./
COPY --chown=tomori:tomori src/init/assets.ts ./src/init/assets.ts
COPY --chown=tomori:tomori src/utils/security/ ./src/utils/security/
COPY --chown=tomori:tomori scripts/devtools/downloadAssets.ts ./scripts/devtools/downloadAssets.ts
RUN bun run setup:assets

COPY --chown=tomori:tomori src/ ./src/

# Shipped so Docker Compose users can run backup and restore inside the container without host Bun.
COPY --chown=tomori:tomori scripts/ ./scripts/

COPY --chown=tomori:tomori assets/img/ ./assets/img/

COPY --chown=tomori:tomori tokenizers/ ./tokenizers/

# AWS RDS requires its dedicated CA bundle here (Azure PostgreSQL uses the OS trust store).
COPY --chown=tomori:tomori docker/certs/ ./certs/

ENV NODE_ENV=production
ENV RUN_ENV=production
ENV TOKENIZER_ASSET_DIR=./tokenizers

# Cloud Run injects PORT=8080: the health server binds to 0.0.0.0:$PORT.
EXPOSE 8080

# Used by local docker run: Cloud Run uses its own TCP startup probe on PORT.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://0.0.0.0:${PORT:-8080}/health || exit 1

CMD ["bun", "run", "src/index.ts"]
