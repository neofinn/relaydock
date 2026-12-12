# syntax=docker/dockerfile:1
# Docker Environment Gateway. Build from the repository root:
#   docker build -f apps/env-gateway/Dockerfile -t relaydock/env-gateway .
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/env-gateway/package.json apps/env-gateway/
# Optional: --secret id=extra_ca,src=ca.pem when building behind a TLS-intercepting proxy.
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    npm ci -w @relaydock/shared -w @relaydock/env-gateway --include-workspace-root
COPY packages/shared packages/shared
COPY apps/env-gateway apps/env-gateway
RUN npm run build -w @relaydock/shared && npm run build -w @relaydock/env-gateway \
    && npm prune --omit=dev -w @relaydock/shared -w @relaydock/env-gateway

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/shared/package.json packages/shared/package.json
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/env-gateway/package.json apps/env-gateway/package.json
COPY --from=build /app/apps/env-gateway/dist apps/env-gateway/dist
EXPOSE 8787
CMD ["node", "apps/env-gateway/dist/index.js"]
