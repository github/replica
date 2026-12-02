const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"])

// The GitHub Copilot app's published client metadata lists github-app://oauth/callback. Cursor
// desktop registered its cursor:// callback before switching to a loopback address.
const privateUseRedirectSchemes = new Set(["cursor:", "github-app:"])

/** Accepts HTTPS, loopback HTTP, or a supported app scheme, without a fragment. */
export function isAllowedAgentRedirectUri(uri: string) {
  const url = URL.canParse(uri) ? new URL(uri) : null
  return Boolean(
    url &&
    !uri.includes("#") &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" && loopbackHosts.has(url.hostname)) ||
      privateUseRedirectSchemes.has(url.protocol)),
  )
}
