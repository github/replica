FROM docker.io/library/node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

# Install base packages and require the CVE-2026-111497 Brotli fix.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git libbrotli1 openssl \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' libbrotli1)" ge "1.0.9-2+deb12u1" \
    && rm -rf /var/lib/apt/lists/*

USER node
