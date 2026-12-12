FROM node:22-slim
# Durable Objects for container classes follow the container rollout, so bump this when seat methods change and the
# image doesn't (otherwise the seats keep running the previous Worker code).
LABEL seat-api-revision="2026-12-12.12"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY server.mjs ./
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "server.mjs"]
