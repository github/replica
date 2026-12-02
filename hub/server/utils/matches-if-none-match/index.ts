/** Applies RFC 9110's weak comparison of an `If-None-Match` header with a response entity tag. */
export function matchesIfNoneMatch(header: string | undefined, entityTag: string): boolean {
  if (!header) return false
  if (header.trim() === "*") return true
  const opaque = entityTag.replace(/^W\//, "")
  // Quoted tags may contain commas, so read whole tags rather than splitting the list.
  for (const [, tag] of header.matchAll(/(?:W\/)?("[^"]*")/g)) {
    if (tag === opaque) return true
  }
  return false
}
