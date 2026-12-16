# Images for RelayDock project environments.
#   workspace (default): Node, Python, git, build tools.
#   mobile: workspace + Node 24, JDK 21, Android SDK, Capacitor/Expo CLIs, for building Android and iOS apps.
#   studio: workspace + ffmpeg, Chromium, bun, uv and the video/marketing tools and skills (HyperFrames, reanimate,
#           marketingskills, Agent Reach) at pinned versions, for making videos and marketing research.
# Build on the VPS: docker build --target workspace -t relaydock/workspace:latest apps/env-gateway/workspace-image
#                   docker build --target mobile -t relaydock/workspace-mobile:latest apps/env-gateway/workspace-image
#                   docker build --target studio -t relaydock/workspace-studio:latest apps/env-gateway/workspace-image

FROM node:22-bookworm-slim AS base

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

# ---------------------------------------------------------------------------------------------------------------
FROM eclipse-temurin:21-jdk AS jdk
FROM node:24-bookworm-slim AS node24

FROM base AS mobile
USER root
# Node 24 (Capacitor 9 needs it) replaces Node 22; JDK 21 for Gradle / Android Gradle Plugin.
RUN rm -rf /usr/local/lib/node_modules /usr/local/include/node /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=node24 /usr/local/ /usr/local/
COPY --from=jdk /opt/java/openjdk /opt/java/openjdk
ARG ANDROID_CMDLINE_TOOLS=13114758
ENV JAVA_HOME=/opt/java/openjdk ANDROID_HOME=/opt/android-sdk ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_USER_HOME=/workspace/.gradle
ENV PATH=/workspace/.npm-global/bin:$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH
RUN corepack enable \
    && mkdir -p $ANDROID_HOME/cmdline-tools \
    && curl -fsSL -o /tmp/tools.zip https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS}_latest.zip \
    && unzip -q /tmp/tools.zip -d $ANDROID_HOME/cmdline-tools && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
    && rm /tmp/tools.zip \
    && (yes | sdkmanager --licenses >/dev/null) \
    && sdkmanager --install "platform-tools" "platforms;android-36" "platforms;android-37.0" "build-tools;36.0.0" "build-tools;37.0.0" >/dev/null \
    && chown -R 1000:1000 $ANDROID_HOME
RUN npm install -g --prefix /usr/local --cache /tmp/npm-cache @capacitor/cli eas-cli && rm -rf /tmp/npm-cache
COPY MOBILE.md /opt/relaydock/MOBILE.md
# Login shells (bash -l) reset PATH: keep the Android/Java tools on it there too.
RUN printf 'export JAVA_HOME=%s ANDROID_HOME=%s ANDROID_SDK_ROOT=%s\nexport PATH="%s"\n' "$JAVA_HOME" "$ANDROID_HOME" "$ANDROID_HOME" "$PATH" > /etc/profile.d/relaydock-mobile.sh
USER 1000:1000

# ---------------------------------------------------------------------------------------------------------------
FROM base AS studio
USER root
ARG HYPERFRAMES_VERSION=0.10.46
ARG HYPERFRAMES_REF=87e79e667099be96fb714a8f01149f23c29f3a20
ARG REANIMATE_REF=3f7a55a2986a84ca2173e86ee9127eefe31d046d
ARG MARKETINGSKILLS_REF=913b9028f33948979784d5fe012f604d42eb9b7c
ARG AGENT_REACH_VERSION=1.6.2
# Telemetry off: HyperFrames sends usage events unless told not to. Nothing leaves the environment by default.
ENV HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers \
    BUN_INSTALL=/opt/bun UV_TOOL_DIR=/opt/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin UV_PYTHON_INSTALL_DIR=/opt/uv-python
ENV PATH=/workspace/.npm-global/bin:/opt/bun/bin:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-noto-color-emoji fonts-liberation \
    && rm -rf /var/lib/apt/lists/*
# The HyperFrames CLI, with the chrome-headless-shell build it renders with (at a fixed path, readable by uid 1000).
RUN npm install -g --prefix /usr/local --cache /tmp/npm-cache "hyperframes@${HYPERFRAMES_VERSION}" && rm -rf /tmp/npm-cache \
    && HOME=/tmp/hf hyperframes browser ensure \
    && mv "$(dirname "$(find /tmp/hf/.cache -type f -name chrome-headless-shell | head -1)")" /opt/hf-chrome \
    && rm -rf /tmp/hf && chmod -R a+rX /opt/hf-chrome
ENV HYPERFRAMES_BROWSER_PATH=/opt/hf-chrome/chrome-headless-shell
# bun (reanimate's scripts) and uv + Agent Reach (read-only web, YouTube, GitHub, Reddit... reading).
# Agent Reach comes from its GitHub release: the PyPI package with the same name is a different project.
RUN curl -fsSL https://bun.sh/install | bash && chmod -R a+rX /opt/bun \
    && curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin INSTALLER_NO_MODIFY_PATH=1 sh \
    && uv tool install --python 3.12 "https://github.com/Panniantong/Agent-Reach/releases/download/v${AGENT_REACH_VERSION}/agent-reach.zip" \
    && chmod -R a+rX /opt/uv-tools /opt/uv-python
# Skills, pinned to commits: /opt/skills/<name>/SKILL.md, plus an index the agent reads first.
COPY skills-index.sh /opt/relaydock/skills-index.sh
RUN set -e; mkdir -p /opt/skills /tmp/src && cd /tmp/src \
    && fetch() { git init -q "$1" && git -C "$1" fetch -q --depth 1 "$2" "$3" && git -C "$1" checkout -q FETCH_HEAD; } \
    && fetch hf https://github.com/heygen-com/hyperframes "$HYPERFRAMES_REF" \
    && fetch ra https://github.com/NiazMorshed2007/reanimate "$REANIMATE_REF" \
    && fetch mk https://github.com/coreyhaines31/marketingskills "$MARKETINGSKILLS_REF" \
    && for d in hf/skills/*/ ra/skills/*/ mk/skills/*/; do if [ -f "$d/SKILL.md" ]; then cp -r "$d" /opt/skills/; fi; done \
    && cp -r "$(dirname "$(find /opt/uv-tools -path '*agent_reach/skill/SKILL.md' | head -1)")" /opt/skills/agent-reach \
    && mv /opt/skills/agent-reach/SKILL_en.md /opt/skills/agent-reach/SKILL.md \
    && rm -rf /tmp/src /opt/skills/community \
    && cd /opt/skills/reanimate/scripts && bun install --silent && rm -rf /root/.bun/install/cache \
    && bunx playwright install --with-deps chromium && rm -rf /var/lib/apt/lists/* && chmod -R a+rX /opt/pw-browsers \
    && sh /opt/relaydock/skills-index.sh /opt/skills > /opt/skills/INDEX.md \
    && chown -R 1000:1000 /opt/skills \
    && rm -rf /workspace/.cache /workspace/.config /root/.cache /root/.bun
COPY STUDIO.md /opt/relaydock/STUDIO.md
RUN printf 'export PATH="%s" PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers HYPERFRAMES_BROWSER_PATH=/opt/hf-chrome/chrome-headless-shell HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 BUN_INSTALL=/opt/bun\n' "$PATH" > /etc/profile.d/relaydock-studio.sh
USER 1000:1000

# ---------------------------------------------------------------------------------------------------------------
# Last stage = what a plain `docker build` (no --target) produces: the default workspace image.
FROM base AS workspace
