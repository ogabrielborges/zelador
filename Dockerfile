FROM node:20-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends iputils-ping ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend/v1

COPY backend/v1/package.json backend/v1/package-lock.json ./
RUN npm ci --omit=dev

COPY backend/v1 ./
COPY frontend /app/frontend

ENV NODE_ENV=production
ENV PORT=3000
ENV FRONTEND_DIR=/app/frontend

EXPOSE 3000

CMD ["node", "server.js"]
