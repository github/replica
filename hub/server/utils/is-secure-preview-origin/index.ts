/** Browsers accept `Secure` cookies from HTTPS and from `localhost` hosts, even over HTTP. */
export function isSecurePreviewOrigin(previewBaseOrigin: string): boolean {
  const { protocol, hostname } = new URL(previewBaseOrigin)
  return protocol === "https:" || hostname === "localhost" || hostname.endsWith(".localhost")
}
