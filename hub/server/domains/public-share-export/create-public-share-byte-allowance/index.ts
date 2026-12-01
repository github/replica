const minimumReservationBytes = 64 * 1024

/**
 * Bounds bytes held in memory for storage reads. Each reservation covers at least 64 KiB and
 * returns null when the allowance is full; its release function is safe to call twice.
 */
export function createPublicShareByteAllowance(maximumBytes: number) {
  let reservedBytes = 0
  return function reserve(byteLength: number): (() => void) | null {
    const bytes = Math.max(byteLength, minimumReservationBytes)
    if (bytes > maximumBytes - reservedBytes) return null
    reservedBytes += bytes
    let released = false
    return () => {
      if (released) return
      released = true
      reservedBytes -= bytes
    }
  }
}
