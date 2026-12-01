export const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"])

// The GitHub Copilot app's published client metadata lists github-app://oauth/callback. Cursor
// desktop registered its cursor:// callback before switching to a loopback address.
export const privateUseRedirectSchemes = new Set(["cursor:", "github-app:"])
