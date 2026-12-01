import { useEffect, useEffectEvent } from "react"
import { useRevalidator } from "react-router"

/**
 * Reloads the current route's data every `intervalMs` while `active` is true, skipping a tick while
 * a reload is running or the page is hidden. It stops as soon as `active` becomes false.
 */
export function useRevalidateWhile(active: boolean, intervalMs: number) {
  const revalidator = useRevalidator()
  const tick = useEffectEvent(() => {
    if (revalidator.state === "idle" && document.visibilityState !== "hidden") {
      void revalidator.revalidate()
    }
  })
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(tick, intervalMs)
    return () => window.clearInterval(timer)
  }, [active, intervalMs])
}
