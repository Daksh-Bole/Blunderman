# Build from the repository root: docker build -f apps/web/Dockerfile --build-arg API_URL=http://api:4000 .
FROM node:22-bookworm-slim AS build
# Next.js bakes the rewrite target in at build time.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @blunderman/core --workspace @blunderman/web --include-workspace-root
COPY packages/core packages/core
COPY apps/web apps/web
RUN npm run build -w @blunderman/core && npm run build -w @blunderman/web

FROM node:22-bookworm-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
