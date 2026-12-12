# Default image for RelayDock project environments.
# Build on the VPS: docker build -t relaydock/workspace:latest apps/env-gateway/workspace-image
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl git openssh-client build-essential python3 python3-pip python3-venv \
      jq ripgrep less procps unzip xz-utils findutils coreutils \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable \
    && mkdir -p /workspace && chown 1000:1000 /workspace

# The base image already has user `node` with uid/gid 1000; environments run as 1000:1000.
ENV HOME=/workspace NPM_CONFIG_PREFIX=/workspace/.npm-global PATH=/workspace/.npm-global/bin:$PATH
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]
