// Node.js 24.22.2 and Debian bookworm's libbrotli1 1.0.9-2+deb12u1 fix CVE-2026-111497.
export const patchedImageProbe = `dpkg --compare-versions "$(node -p process.versions.node)" ge 24.22.2 || { echo "Node.js $(node -v) predates the Brotli fix" >&2; exit 1; }
brotli="$(dpkg-query -W -f='\${Version}' libbrotli1 2>/dev/null || true)"
[ -z "$brotli" ] || dpkg --compare-versions "$brotli" ge 1.0.9-2+deb12u1 || { echo "libbrotli1 $brotli predates the Brotli fix" >&2; exit 1; }`
