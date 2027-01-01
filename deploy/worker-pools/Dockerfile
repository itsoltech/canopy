# Use a trusted Canopy worker image with the agent CLIs required by the pool.
ARG WORKER_IMAGE=ghcr.io/itsoltech/canopy-worker:nightly
FROM tailscale/tailscale:v1.96.4 AS tailscale
FROM ${WORKER_IMAGE}
USER root
COPY --from=tailscale /usr/local/bin/tailscale /usr/local/bin/tailscaled /usr/local/bin/
RUN command -v timeout >/dev/null \
 && install -d -o canopy -g canopy -m 0700 /workspace \
 && test ! -e /home/canopy/.config/canopy/worker.json
USER canopy
WORKDIR /workspace
