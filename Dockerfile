# syntax=docker/dockerfile:1.7
# Canopy images (docs/release.md, docs/deploy.md):
#   docker buildx build --target gateway|worker|push-relay --build-arg CANOPY_VERSION=1.2.3 --platform linux/amd64,linux/arm64 .
#   docker buildx build --target gateway-prebuilt|worker-prebuilt --build-context prebuilt=dist/release --platform linux/amd64,linux/arm64 .
# Build stages run on the build platform. Gateway and worker cross-compile, and the relay bundle is portable JavaScript.

ARG BUN_VERSION=1.4.5

FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts \
      --filter @canopy/gateway --filter @canopy/worker --filter @canopy/web
ARG CANOPY_VERSION=0.0.0-dev
ENV CANOPY_VERSION=${CANOPY_VERSION}

FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS push-relay-build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts --filter @canopy/push-relay \
 && bun scripts/build-push-relay.ts /out

FROM oven/bun:${BUN_VERSION}-slim AS push-relay
ARG CANOPY_VERSION=0.0.0-dev
ARG CANOPY_REVISION=unknown
LABEL org.opencontainers.image.title="canopy-push-relay" \
      org.opencontainers.image.description="Canopy mobile push relay" \
      org.opencontainers.image.source="https://github.com/itsoltech/canopy" \
      org.opencontainers.image.version="${CANOPY_VERSION}" \
      org.opencontainers.image.revision="${CANOPY_REVISION}"
COPY --from=push-relay-build /out/relay.js /app/relay.js
COPY --from=push-relay-build /out/THIRD_PARTY_NOTICES.txt /usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt
ENV CANOPY_VERSION=${CANOPY_VERSION} CANOPY_PUSH_RELAY_HOST=0.0.0.0
USER 65532:65532
WORKDIR /app
EXPOSE 24444
ENTRYPOINT ["/usr/local/bin/bun", "/app/relay.js"]

# The web is target-independent JavaScript; the gateway binary embeds it (canopy-gateway web).
FROM build AS web-build
RUN bun scripts/build-web.ts --outdir /out/web

FROM web-build AS gateway-build
RUN apt-get update && apt-get install -y --no-install-recommends clang lld && rm -rf /var/lib/apt/lists/*
ARG TARGETARCH
ARG CANOPY_BUILD_SQLITE_RUNTIME
RUN bun scripts/build-binaries.ts --app gateway --target "linux-$(echo "$TARGETARCH" | sed s/amd64/x64/)" --outdir /out \
      --web /out/web \
 && mv /out/*.licenses.txt /out/THIRD_PARTY_NOTICES.txt \
 && mv /out/canopy-gateway-* /out/canopy-gateway

FROM build AS worker-build
ARG TARGETARCH
RUN bun scripts/build-binaries.ts --app worker --target "linux-$(echo "$TARGETARCH" | sed s/amd64/x64/)" --outdir /out \
 && mv /out/*.licenses.txt /out/THIRD_PARTY_NOTICES.txt \
 && mv /out/canopy-worker-* /out/canopy-worker

# Gateway: gRPC (HTTP/2) for workers and the BFF on 7443, the web app (BFF and SPA) on 3000; CANOPY_WEB=off for
# headless. The SQLite runtime uses a private writable data volume. Updates replace the image.
FROM debian:bookworm-slim AS gateway-base
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates libstdc++6 socat \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 65532 canopy \
 && useradd --create-home --uid 65532 --gid 65532 --shell /usr/sbin/nologin canopy \
 && install -d -o 65532 -g 65532 /home/canopy/.cache /home/canopy/.cache/canopy \
      /home/canopy/.local /home/canopy/.local/share /home/canopy/.local/share/canopy \
 && install -d -m 0700 -o 65532 -g 65532 /home/canopy/.local/share/canopy/database
LABEL tech.itsol.canopy.database-preflight="1" \
      org.opencontainers.image.title="canopy-gateway" \
      org.opencontainers.image.description="Canopy gateway and web app: workers, threads, the BFF and the SPA" \
      org.opencontainers.image.source="https://github.com/itsoltech/canopy"
COPY deploy/docker-compose.sqlite.yml /usr/share/canopy/docker-compose.sqlite.yml
# sharp's native library is extracted on first start; /tmp is writable for the nonroot user. The web listens on every
# container interface on the private control network. Compose relays only WorkerLink into the worker network.
ENV HOME=/home/canopy CANOPY_INSTALL_KIND=docker CANOPY_NATIVE_DIR=/tmp/canopy-native \
    CANOPY_HOST=0.0.0.0 CANOPY_PORT=7443 CANOPY_WEB_HOST=0.0.0.0 CANOPY_WEB_PORT=3000
USER 65532:65532
EXPOSE 7443 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["/usr/local/bin/canopy-gateway", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/canopy-gateway"]

FROM --platform=$BUILDPLATFORM debian:bookworm-slim AS gateway-prebuilt-src
ARG TARGETARCH
RUN --mount=type=bind,from=prebuilt,target=/prebuilt \
    arch="$(echo "$TARGETARCH" | sed s/amd64/x64/)" \
 && install -D -m 0755 "/prebuilt/canopy-gateway-linux-${arch}" /out/canopy-gateway \
 && install -D -m 0644 "/prebuilt/canopy-gateway-linux-${arch}.licenses.txt" /out/THIRD_PARTY_NOTICES.txt

FROM gateway-base AS gateway-prebuilt
ARG CANOPY_VERSION=0.0.0-dev
ARG CANOPY_REVISION=unknown
LABEL org.opencontainers.image.version="${CANOPY_VERSION}" \
      org.opencontainers.image.revision="${CANOPY_REVISION}"
COPY --from=gateway-prebuilt-src /out/canopy-gateway /usr/local/bin/canopy-gateway
COPY --from=gateway-prebuilt-src /out/THIRD_PARTY_NOTICES.txt /usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt
ENV CANOPY_VERSION=${CANOPY_VERSION}

FROM gateway-base AS gateway
ARG CANOPY_VERSION=0.0.0-dev
ARG CANOPY_REVISION=unknown
LABEL org.opencontainers.image.version="${CANOPY_VERSION}" \
      org.opencontainers.image.revision="${CANOPY_REVISION}"
COPY --from=gateway-build /out/canopy-gateway /usr/local/bin/canopy-gateway
COPY --from=gateway-build /out/THIRD_PARTY_NOTICES.txt /usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt
ENV CANOPY_VERSION=${CANOPY_VERSION}

# Worker: runs agent turns with the CLIs it finds on PATH (claude, codex, grok are not included: extend this
# image or mount them, docs/deploy.md). Enrollment, logins and the journal live in the /home/canopy volume.
FROM debian:bookworm-slim AS worker-base
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg git openssh-client procps tini \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 10001 --user-group --shell /bin/bash canopy
LABEL org.opencontainers.image.title="canopy-worker" \
      org.opencontainers.image.description="Canopy worker (agent CLIs not included)" \
      org.opencontainers.image.source="https://github.com/itsoltech/canopy"
ENV CANOPY_WORKER_STATUS_FILE=/tmp/canopy-worker-status.json \
    CANOPY_WORKTREES_ROOT=/home/canopy/.local/share/canopy/worktrees
USER canopy
WORKDIR /home/canopy
VOLUME ["/home/canopy"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD ["/usr/local/bin/canopy-worker", "healthcheck"]
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/canopy-worker"]

FROM --platform=$BUILDPLATFORM debian:bookworm-slim AS worker-prebuilt-src
ARG TARGETARCH
RUN --mount=type=bind,from=prebuilt,target=/prebuilt \
    arch="$(echo "$TARGETARCH" | sed s/amd64/x64/)" \
 && install -D -m 0755 "/prebuilt/canopy-worker-linux-${arch}" /out/canopy-worker \
 && install -D -m 0644 "/prebuilt/canopy-worker-linux-${arch}.licenses.txt" /out/THIRD_PARTY_NOTICES.txt

FROM worker-base AS worker-prebuilt
ARG CANOPY_VERSION=0.0.0-dev
ARG CANOPY_REVISION=unknown
LABEL org.opencontainers.image.version="${CANOPY_VERSION}" \
      org.opencontainers.image.revision="${CANOPY_REVISION}"
COPY --from=worker-prebuilt-src /out/canopy-worker /usr/local/bin/canopy-worker
COPY --from=worker-prebuilt-src /out/THIRD_PARTY_NOTICES.txt /usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt
ENV CANOPY_VERSION=${CANOPY_VERSION}

FROM worker-base AS worker
ARG CANOPY_VERSION=0.0.0-dev
ARG CANOPY_REVISION=unknown
LABEL org.opencontainers.image.version="${CANOPY_VERSION}" \
      org.opencontainers.image.revision="${CANOPY_REVISION}"
COPY --from=worker-build /out/canopy-worker /usr/local/bin/canopy-worker
COPY --from=worker-build /out/THIRD_PARTY_NOTICES.txt /usr/share/doc/canopy/THIRD_PARTY_NOTICES.txt
ENV CANOPY_VERSION=${CANOPY_VERSION}
