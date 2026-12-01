export const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"])

// Cursor desktop registered this callback before switching to a loopback address.
export const privateUseRedirectSchemes = new Set(["cursor:"])
