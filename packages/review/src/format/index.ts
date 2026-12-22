export function count(items: number, one: string, many = `${one}s`) {
  return `${items} ${items === 1 ? one : many}`
}

// Joins names as "a", "a and b" or "a, b and c".
export const list = (names: string[]) =>
  names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`

export function duration(ms: number) {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`
  return `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min`
}

// The runtime reports billed AI units in billionths.
export const credits = (nanoAiu: number) => `${(nanoAiu / 1e9).toFixed(1)} AI credits`
