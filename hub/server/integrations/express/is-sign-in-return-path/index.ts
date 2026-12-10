const maximumLength = 1_024
const origin = "http://hub.invalid"
// Express owns these paths, so returning to them could replay an API or preview request.
const serverOwnedPath = /^\/(?:api|__replica|mcp|authorize|register|token|revoke)(?:[/?]|$)/i

/** Accepts a Hub page path and query that are safe to open after sign-in. */
export function isSignInReturnPath(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > maximumLength ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    /[\s\\#]/.test(value) ||
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Check individual ASCII controls; grapheme segmentation is unnecessary.
    [...value].some((character) => character < " " || character === "\u007f") ||
    serverOwnedPath.test(value)
  ) {
    return false
  }
  const url = new URL(value, origin)
  return url.origin === origin && `${url.pathname}${url.search}` === value
}
