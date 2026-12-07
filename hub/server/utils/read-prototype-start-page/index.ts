import { normalizeStartPage } from "../normalize-start-page/index.ts"

/**
 * Reads the local route from `.prototype` content, or returns null when the content is not strict
 * UTF-8 JSON with a safe `startPage` route. Other legacy fields are ignored.
 */
export function readPrototypeStartPage(content: Uint8Array): string | null {
  let value: unknown
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content))
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const route: unknown = (value as Record<string, unknown>).startPage
  if (typeof route !== "string" || !route.startsWith("/")) return null
  return normalizeStartPage(route)
}
