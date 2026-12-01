/** Applies RFC 9110's weak comparison of an `If-None-Match` header with a response entity tag. */
export function matchesIfNoneMatch(header: string | undefined, entityTag: string): boolean {
  if (!header) return false
  const opaque = entityTag.replace(/^W\//, "")
  return header.split(",").some((candidate) => {
    const tag = candidate.trim()
    return tag === "*" || tag.replace(/^W\//, "") === opaque
  })
}
