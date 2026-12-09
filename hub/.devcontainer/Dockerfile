FROM docker.io/library/node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c

# Install base packages and require the CVE-2026-111497 Brotli fix.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git libbrotli1 openssl \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libbrotli1)" ge "1.0.9-2+deb12u1" \
    && rm -rf /var/lib/apt/lists/*

USER node
