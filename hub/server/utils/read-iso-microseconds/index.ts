/** Reads an ISO 8601 instant with up to six fractional digits as exact microseconds since 1970. */
export function readIsoMicroseconds(value: string) {
  const fraction = /\.(\d+)(?=Z|[+-]\d{2}:\d{2}$)/.exec(value)?.[1] ?? ""
  const seconds = Date.parse(value.replace(/\.\d+(?=Z|[+-]\d{2}:\d{2}$)/, ""))
  return BigInt(seconds) * 1000n + BigInt(fraction.padEnd(6, "0").slice(0, 6))
}
