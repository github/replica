# syntax=docker/dockerfile:1
FROM docker.io/library/node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY hub/package.json hub/package-lock.json hub/.npmrc ./
COPY hub/schema ./schema
COPY hub/prisma7.config.ts ./
ARG NPM_REGISTRY
RUN --mount=type=cache,id=replica-hub-npm,target=/root/.npm \
    if [ -n "$NPM_REGISTRY" ]; then \
      node -e 'const fs=require("node:fs"); const lock=JSON.parse(fs.readFileSync("package-lock.json","utf8")); for(const entry of Object.values(lock.packages)){delete entry.resolved} fs.writeFileSync("package-lock.json",JSON.stringify(lock))'; \
      export npm_config_registry="$NPM_REGISTRY"; \
    fi; \
    npm ci --include=optional --engine-strict --fetch-retries=5 --prefer-offline --no-audit --no-fund
COPY hub/ .
RUN npm run build:runtime \
    && chmod -R u=rwX,go=rX package.json package-lock.json prisma7.config.ts schema dist \
      client/utils/prototype-controls

FROM docker.io/library/node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS learning
WORKDIR /opt/replica/learning
COPY packages/learning/package.json packages/learning/package-lock.json ./
COPY hub/.npmrc ./
ARG NPM_REGISTRY
RUN --mount=type=cache,id=replica-learning-npm,target=/root/.npm \
    if [ -n "$NPM_REGISTRY" ]; then \
      node -e 'const fs=require("node:fs"); const lock=JSON.parse(fs.readFileSync("package-lock.json","utf8")); for(const entry of Object.values(lock.packages)){delete entry.resolved} fs.writeFileSync("package-lock.json",JSON.stringify(lock))'; \
      export npm_config_registry="$NPM_REGISTRY"; \
    fi; \
    npm ci --omit=dev --include=optional --engine-strict --fetch-retries=5 --prefer-offline --no-audit --no-fund \
    && if [ ! -f node_modules/@github/copilot-sdk/package.json ]; then \
      echo "Copilot SDK was not installed" >&2; exit 1; \
    fi
COPY packages/learning/ .
RUN find . -path ./node_modules -prune -o -exec chmod u=rwX,go=rX {} +

FROM docker.io/library/node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS runtime
WORKDIR /app
# Refuse a Brotli library older than the CVE-2026-111497 fix.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && brotli="$(dpkg-query -W -f='${Version}' libbrotli1 2>/dev/null || true)" \
    && { [ -z "$brotli" ] || dpkg --compare-versions "$brotli" ge "1.0.9-2+deb12u1"; } \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3001 RUNTIME_MODE=combined \
    CLIENT_DIRECTORY=/app/dist/client SHUTDOWN_TIMEOUT_MS=30000 \
    REPLICA_LEARNING_CLI=/opt/replica/learning/bin/replica-learning.mjs
COPY --from=build /app/package.json /app/package-lock.json /app/.npmrc ./
COPY --from=build /app/schema ./schema
COPY --from=build /app/prisma7.config.ts ./
COPY --from=build /app/node_modules ./node_modules
RUN npm prune --omit=dev --ignore-scripts --offline && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/client/utils/prototype-controls/controls-validation.mjs /app/client/utils/prototype-controls/controls-shared.mjs /app/client/utils/prototype-controls/controls-shape.cjs ./client/utils/prototype-controls/
COPY --from=learning /opt/replica/learning /opt/replica/learning
RUN mkdir -p /app/storage/learning && chown -R node:node /app/storage
USER node
EXPOSE 3001
CMD ["node", "dist/server/index.js"]
