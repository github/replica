import { useCallback, useEffect, useRef, useState } from "react"

import { copy } from "@utils/prototype-canvas/en"
import { prototypeCanvasRequest } from "@utils/prototype-canvas-request"
import type { HubStatus } from "@utils/prototype-canvas/types"

type Props = {
  token: string
  onStatus: (status: HubStatus) => void
  onError: (message: string) => void
  onTimeout: (message: string) => void
}

const BROWSER_TITLE_STATUS_TIMEOUT_MS = 3_000

/** Applies only current Hub responses and keeps background polling from recording activity. */
export function useHubStatus({ token, onStatus, onError, onTimeout }: Props) {
  const [status, setStatus] = useState<HubStatus | null>(null)
  const currentStatus = useRef<HubStatus | null>(null)
  const latestRequest = useRef(0)
  const inFlight = useRef(0)
  const changingHub = useRef(false)
  const periodicFailures = useRef(0)
  const pendingStatus = useRef<Promise<HubStatus | null> | null>(null)
  const pendingSelection = useRef<Promise<void> | null>(null)

  const refresh = useCallback(
    (reason?: "open" | "interaction", periodic = false) => {
      if (changingHub.current || (periodic && inFlight.current > 0)) return Promise.resolve()

      inFlight.current += 1
      const requestId = ++latestRequest.current
      const request = (async () => {
        try {
          const interactive = reason === "open" || reason === "interaction"
          const next = await prototypeCanvasRequest<HubStatus>(
            interactive
              ? reason === "open"
                ? "/api/hub/open"
                : "/api/hub/activity"
              : "/api/hub/status",
            token,
            interactive ? { method: "POST", body: "{}" } : {},
          )
          if (requestId !== latestRequest.current || changingHub.current) return null

          const previous = currentStatus.current
          const targetChanged =
            previous &&
            ((next.repository && next.repository !== previous.repository) ||
              (next.branch && next.branch !== previous.branch) ||
              (next.hubOrigin && next.hubOrigin !== previous.hubOrigin))
          if (
            periodic &&
            next.state === "unavailable" &&
            previous &&
            !targetChanged &&
            ++periodicFailures.current < 2
          )
            return previous
          if (next.state !== "unavailable" || !periodic || targetChanged)
            periodicFailures.current = 0
          currentStatus.current = next
          setStatus(next)
          const startPageError = next.prototype?.startPageImportError || next.localStartPageError
          if (startPageError) onError(startPageError)
          onStatus(next)
          return next
        } catch (cause) {
          if (requestId !== latestRequest.current || changingHub.current) return null

          const accessDenied =
            cause instanceof Error &&
            "statusCode" in cause &&
            (cause.statusCode === 401 || cause.statusCode === 403)
          if (periodic && !accessDenied && currentStatus.current && ++periodicFailures.current < 2)
            return currentStatus.current
          if (!periodic) periodicFailures.current = 0
          const message = cause instanceof Error ? cause.message : String(cause)
          const previous = currentStatus.current
          const unavailable: HubStatus = {
            state: "unavailable",
            repository: previous?.repository,
            branch: previous?.branch,
            hubOrigin: previous?.hubOrigin,
            message: copy.hubStatusUnavailable(message),
          }
          currentStatus.current = unavailable
          setStatus(unavailable)
          onError(message)
          return null
        } finally {
          inFlight.current -= 1
        }
      })()
      pendingStatus.current = request
      return request.then(() => {})
    },
    [token, onStatus, onError],
  )

  const waitForStatus = useCallback(async () => {
    const timedOut = Symbol("Hub status timeout")
    let timer = 0
    const deadline = new Promise<typeof timedOut>((resolve) => {
      timer = window.setTimeout(() => {
        onTimeout(copy.hubStatusTimeout)
        resolve(timedOut)
      }, BROWSER_TITLE_STATUS_TIMEOUT_MS)
    })
    try {
      let request = pendingStatus.current
      if (!request && !pendingSelection.current) {
        void refresh("open")
        request = pendingStatus.current
      }
      while (request || pendingSelection.current) {
        const selection = pendingSelection.current
        if (selection) {
          try {
            if ((await Promise.race([selection, deadline])) === timedOut) return null
          } catch (cause) {
            onError(cause instanceof Error ? cause.message : String(cause))
          }
          if (selection === pendingSelection.current) pendingSelection.current = null
          request = pendingStatus.current
          continue
        }
        if (!request) break
        const next = await Promise.race([request, deadline])
        if (next === timedOut) return null
        if (!pendingSelection.current && request === pendingStatus.current) return next
        request = pendingStatus.current
      }
      return null
    } finally {
      window.clearTimeout(timer)
    }
  }, [onError, onTimeout, refresh])

  const select = useCallback(
    (origin: string) => {
      changingHub.current = true
      latestRequest.current += 1
      pendingStatus.current = null
      currentStatus.current = null
      setStatus(null)
      const selection = (async () => {
        try {
          await prototypeCanvasRequest("/api/hub/origin", token, {
            method: "POST",
            body: JSON.stringify({ origin }),
          })
        } finally {
          changingHub.current = false
          await refresh()
        }
      })()
      pendingSelection.current = selection
      return selection.finally(() => {
        if (pendingSelection.current === selection) pendingSelection.current = null
      })
    },
    [token, refresh],
  )

  useEffect(() => {
    const initial = window.setTimeout(() => {
      if (!pendingStatus.current) void refresh("open")
    }, 0)
    const timer = window.setInterval(() => void refresh(undefined, true), 15_000)
    function handleFocus() {
      void refresh("interaction")
    }
    window.addEventListener("focus", handleFocus)
    return () => {
      latestRequest.current += 1
      pendingStatus.current = null
      pendingSelection.current = null
      window.clearTimeout(initial)
      window.clearInterval(timer)
      window.removeEventListener("focus", handleFocus)
    }
  }, [refresh])

  async function reset() {
    const next = await prototypeCanvasRequest<HubStatus>("/api/hub/discovery", token, {
      method: "POST",
      body: "{}",
    })
    if (next.discovery?.state !== "valid" || !next.discovery.origin)
      throw new Error(next.discovery?.message || copy.resetHubUnavailable)

    await refresh()
    return next.discovery.origin
  }

  return { status, refresh, waitForStatus, select, reset }
}
