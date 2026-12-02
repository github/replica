/** Reports whether a request host is the preview base or any name under it, on any port. */
export function isPreviewHost(host: string | undefined, previewBaseOrigin: string): boolean {
  if (!host) return false
  let hostname: string
  try {
    hostname = new URL(`http://${host}`).hostname
  } catch {
    return false
  }
  // DNS treats a trailing root dot as the same name.
  hostname = hostname.replace(/\.$/, "")
  const base = new URL(previewBaseOrigin).hostname.replace(/\.$/, "")
  return hostname === base || hostname.endsWith(`.${base}`)
}
