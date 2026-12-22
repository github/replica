import { useEffect, useState } from "react"

// Browsers run longer timeouts immediately, so wait in steps no longer than this.
const MAXIMUM_TIMEOUT_MS = 2_147_483_647

/** Returns the current time, rendering again as each future deadline passes. */
export function useDeadlineClock(deadlines: readonly number[]) {
  const [now, setNow] = useState(() => Date.now())
  const upcoming = deadlines.filter((deadline) => deadline > now)
  const next = upcoming.length ? Math.min(...upcoming) : null
  useEffect(() => {
    if (next === null) return
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(next - Date.now(), 0), MAXIMUM_TIMEOUT_MS),
    )
    return () => window.clearTimeout(timer)
  }, [next, now])
  return now
}

/** Whether an Undo deadline is still ahead, updating when it passes. */
export function useUndoAvailable(expiresAt: string | null | undefined) {
  const parsed = expiresAt ? Date.parse(expiresAt) : Number.NaN
  const deadline = Number.isNaN(parsed) ? null : parsed
  const now = useDeadlineClock(deadline === null ? [] : [deadline])
  return deadline !== null && deadline > now
}
