import type { Request } from "express"

/** Returns every decodable value sent for a cookie name, in header order. */
export function readCookieValues(request: Pick<Request, "headers">, name: string): string[] {
  const values: string[] = []
  for (const pair of request.headers.cookie?.split(";") ?? []) {
    const separator = pair.indexOf("=")
    if (separator < 0 || pair.slice(0, separator).trim() !== name) continue
    try {
      values.push(decodeURIComponent(pair.slice(separator + 1).trim()))
    } catch {
      // A malformed value cannot be a session this Hub issued.
    }
  }
  return values
}
