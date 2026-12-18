FROM docker.io/library/node:26-bookworm-slim@sha256:7aca44a7e957ff8170d0ea1fcfdc4c5828cd31927abd829007d4e5b668ad207e

# Install base packages and require the CVE-2026-111497 Brotli fix.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git libbrotli1 openssl \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libbrotli1)" ge "1.0.9-2+deb12u1" \
    && rm -rf /var/lib/apt/lists/*

USER node
