import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react"

import type { Props } from "./types"

export function useCanvasReviewUpdates({ enabled, scope, token, refresh, deny }: Props) {
  const onRefresh = useEffectEvent(refresh)
  const onDenied = useEffectEvent(deny)
  const current = useRef({ enabled, scope })
  useLayoutEffect(() => {
    current.current = { enabled, scope }
  }, [enabled, scope])
  useEffect(() => {
    if (!enabled) return
    let active = true
    let denied = false
    let live = false
    let backoff = 1000
    let retry: ReturnType<typeof setTimeout>
    const abort = new AbortController()
    const interval = window.setInterval(() => {
      if (!denied && current.current.enabled && current.current.scope === scope) onRefresh(live)
    }, 30_000)
    // Thread receipts do not send live events, so focus reloads read state.
    function refreshOnFocus() {
      if (!denied && current.current.enabled && current.current.scope === scope) onRefresh(false)
    }
    window.addEventListener("focus", refreshOnFocus)

    async function connect() {
      live = false
      try {
        const response = await fetch(`/api/hub/events?${scope}`, {
          headers: { "X-Replica-Canvas-Token": token },
          signal: abort.signal,
        })
        if (!active || !current.current.enabled || current.current.scope !== scope) return
        if (response.status === 401 || response.status === 403) {
          denied = true
          onDenied()
          return
        }
        if (!response.ok || !response.body) throw new Error("Live comments are unavailable.")
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let pending = ""
        try {
          while (active && !denied) {
            const chunk = await reader.read()
            if (chunk.done) break
            pending += decoder.decode(chunk.value, { stream: true })
            let end: number
            while ((end = pending.indexOf("\n")) >= 0) {
              if (end > 1024) throw new Error("Invalid live comment message.")
              const frame: unknown = JSON.parse(pending.slice(0, end))
              pending = pending.slice(end + 1)
              if (!active || !current.current.enabled || current.current.scope !== scope) return
              if (!frame || typeof frame !== "object" || !("type" in frame))
                throw new Error("Invalid live comment message.")
              switch (frame.type) {
                case "ready":
                  live = true
                  backoff = 1000
                  onRefresh(false)
                  break
                case "changed":
                  onRefresh(false)
                  break
                case "unavailable":
                  live = false
                  break
                case "denied":
                  denied = true
                  live = false
                  onDenied()
                  return
                default:
                  throw new Error("Invalid live comment message.")
              }
            }
            if (pending.length > 1024) throw new Error("Invalid live comment message.")
          }
        } finally {
          await reader.cancel()
          reader.releaseLock()
        }
      } catch {
        // The ordinary comment read reports failures; transport outages use polling.
        live = false
      } finally {
        live = false
        if (active && !denied) {
          retry = setTimeout(() => void connect(), backoff)
          backoff = Math.min(backoff * 2, 15_000)
        }
      }
    }

    if (scope) void connect()
    return () => {
      active = false
      clearTimeout(retry)
      window.clearInterval(interval)
      window.removeEventListener("focus", refreshOnFocus)
      abort.abort()
    }
  }, [enabled, scope, token])
}
