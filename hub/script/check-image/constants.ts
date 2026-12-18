// Node.js 24.22.2, Node.js 26.12.1 and Debian bookworm's libbrotli1 1.0.9-2+deb12u1 fix CVE-2026-111497.
// Node 26 images must run at least Node.js 26.15.1.
export const patchedImageProbe = `node_version="$(node -p process.versions.node)"
case "$node_version" in 26.*) minimum=26.15.1 ;; *) minimum=24.22.2 ;; esac
dpkg --compare-versions "$node_version" ge "$minimum" || { echo "Node.js $(node -v) is older than the minimum patched version $minimum" >&2; exit 1; }
brotli="$(dpkg-query -W -f='\${Version}' libbrotli1 2>/dev/null || true)"
[ -z "$brotli" ] || dpkg --compare-versions "$brotli" ge 1.0.9-2+deb12u1 || { echo "libbrotli1 $brotli predates the Brotli fix" >&2; exit 1; }`
