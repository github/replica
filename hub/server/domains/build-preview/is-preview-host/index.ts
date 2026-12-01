/** Reports whether a request host is the preview base or any name under it, on any port. */
export function isPreviewHost(host: string | undefined, previewBaseOrigin: string): boolean {
  if (!host) return false
  let hostname: string
  try {
    hostname = new URL(`http://${host}`).hostname
  } catch {
    return false
  }
  const base = new URL(previewBaseOrigin).hostname
  return hostname === base || hostname.endsWith(`.${base}`)
}
