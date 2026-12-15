# Build from the repository root: docker build -f apps/server/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @blunderman/core --workspace @blunderman/server --include-workspace-root
COPY packages/core packages/core
COPY apps/server apps/server
RUN npm run build -w @blunderman/core && npm run build -w @blunderman/server \
  && npm prune --omit=dev --workspace @blunderman/core --workspace @blunderman/server --include-workspace-root

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends stockfish && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production STOCKFISH_PATH=/usr/games/stockfish
WORKDIR /repo
COPY --from=build /repo/package.json ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/core/package.json packages/core/
COPY --from=build /repo/packages/core/dist packages/core/dist
COPY --from=build /repo/apps/server/package.json apps/server/
COPY --from=build /repo/apps/server/dist apps/server/dist
WORKDIR /repo/apps/server
EXPOSE 4000
CMD ["node", "dist/api.js"]
