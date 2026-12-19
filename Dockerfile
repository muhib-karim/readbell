FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY docs ./docs
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app
LABEL org.opencontainers.image.source="https://github.com/muhib-karim/readbell"
LABEL org.opencontainers.image.description="readBell — Email-agnostic read receipts, click tracking, bot/Apple MPP filtering, alerts & Live Console for AI agents (MCP + REST)"
LABEL org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/health || exit 1
CMD ["node", "dist/node.js"]
