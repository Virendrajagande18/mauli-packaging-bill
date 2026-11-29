# Mauli Packaging Bill — FULL application (standalone, Bun).
FROM oven/bun:1-slim
WORKDIR /app

COPY package.json ./
RUN bun install

COPY server.ts build-client.mjs ./
COPY src ./src
COPY client ./client
RUN bun ./build-client.mjs

EXPOSE 3000
ENV PORT=3000
CMD ["bun", "./server.ts"]
