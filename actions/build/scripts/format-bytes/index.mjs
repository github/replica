const KIB = 1024
const MIB = 1024 * 1024

/** Formats a size for people, rounding up so an over-limit size never reads as the limit. */
export function formatBytes(bytes) {
  if (bytes < KIB) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`
  if (bytes < MIB / 10) return `${Math.ceil(bytes / KIB)} KiB`
  const tenths = Math.ceil((bytes / MIB) * 10) / 10
  return `${Number.isInteger(tenths) ? tenths : tenths.toFixed(1)} MiB`
}
