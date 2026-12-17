// Stable JSON with sorted object keys, so equal settings compare equal regardless of key order.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sort(value))
}

function sort(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sort)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sort((value as Record<string, unknown>)[key])]),
  )
}
