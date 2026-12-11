import { useEffect, useRef, useState } from "react"

import { copy } from "@utils/prototype-canvas/en"
import { request } from "@utils/prototype-canvas-request"
import type { HubStatus } from "@utils/prototype-canvas/types"

type Props = {
  token: string
  status: HubStatus | null
  onStatusChange: () => Promise<void>
  onSelectHub: (origin: string) => Promise<HubStatus | null>
  offerOnOpen?: boolean
}

export function useHubConnection({
  token,
  status,
  onStatusChange,
  onSelectHub,
  offerOnOpen = true,
}: Props) {
  const [open, setOpen] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState("")
  const [pollFailed, setPollFailed] = useState(false)
  const [started, setStarted] = useState<{
    repository: string
    hubOrigin: string
    pairing: NonNullable<HubStatus["pairing"]>
  } | null>(null)
  const [cancelledUrls, setCancelledUrls] = useState<string[]>([])
  const [cancelling, setCancelling] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<NonNullable<HubStatus["pairing"]> | null>(null)
  const offered = useRef(false)
  const connectingRef = useRef(false)
  const generation = useRef(0)
  const connectRequest = useRef<Promise<NonNullable<HubStatus["pairing"]> | null> | null>(null)
  const connected = status?.state === "connected" || status?.state === "undiscovered"
  const needsConnection =
    status?.state === "disconnected" ||
    status?.state === "pairing" ||
    status?.state === "unconfigured"
  // While cancelling, the abandoned approval stays visible even if a late poll connected it.
  const candidate =
    cancelling && cancelTarget
      ? cancelTarget
      : connected && !cancelling
        ? null
        : status?.pairing ||
          (started?.repository === status?.repository && started?.hubOrigin === status?.hubOrigin
            ? started?.pairing
            : null)
  const pairing = candidate && cancelledUrls.includes(candidate.verificationUrl) ? null : candidate
  const verificationUrl = pairing?.verificationUrl

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (cancelling) return
      if (connected) {
        setOpen(false)
        setStarted(null)
        setError("")
      } else if (offerOnOpen && needsConnection && status?.repository && !offered.current) {
        offered.current = true
        setOpen(true)
      }
    }, 0)
    return () => window.clearTimeout(timeout)
  }, [cancelling, connected, needsConnection, status?.repository, offerOnOpen])

  useEffect(() => {
    if (!verificationUrl || pollFailed || cancelling) return
    let disposed = false
    let polling = false
    async function poll() {
      if (polling) return
      polling = true
      try {
        const result = await request<{ status: string }>("/api/hub/poll", token, {
          method: "POST",
          body: "{}",
        })
        if (disposed) return
        if (result.status !== "pending") {
          setStarted(null)
          if (result.status !== "approved") setError(copy.connectionApprovalExpired)
          await onStatusChange()
        }
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : String(cause))
          setPollFailed(true)
        }
      } finally {
        polling = false
      }
    }
    const interval = window.setInterval(() => void poll(), 3_000)
    return () => {
      disposed = true
      window.clearInterval(interval)
    }
  }, [
    verificationUrl,
    pollFailed,
    cancelling,
    token,
    onStatusChange,
    status?.repository,
    status?.hubOrigin,
  ])

  async function connect(origin?: string) {
    offered.current = true
    if (connectingRef.current) return
    if (!status?.repository) {
      setError(copy.connectionRepositoryRequired)
      return
    }
    if (!status.hubOrigin && !origin) {
      setError(copy.connectionHubRequired)
      return
    }
    connectingRef.current = true
    const current = ++generation.current
    setConnecting(true)
    setError("")
    setPollFailed(false)
    setCancelledUrls([])
    let settle: ((value: NonNullable<HubStatus["pairing"]> | null) => void) | undefined
    connectRequest.current = new Promise((resolve) => (settle = resolve))
    try {
      if (!status.hubOrigin && origin) {
        const selected = await onSelectHub(origin)
        if (current !== generation.current) {
          settle?.(selected?.pairing ?? null)
          return
        }
        if (selected?.state === "connected" || selected?.state === "undiscovered") return
      }
      const result = await request<NonNullable<HubStatus["pairing"]> & { browserError?: string }>(
        "/api/hub/connect",
        token,
        { method: "POST", body: "{}" },
      )
      settle?.(result)
      // A request that finishes after cancel() may still have created an approval; cancel()
      // abandons it, so it must not be shown or polled.
      if (current !== generation.current) return
      setStarted({
        repository: status.repository,
        hubOrigin: new URL(result.verificationUrl).origin,
        pairing: result,
      })
      if (result.browserError) setError(copy.connectionBrowserFailed(result.browserError))
      await onStatusChange()
    } catch (cause) {
      if (current === generation.current)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      settle?.(null)
      if (current === generation.current) {
        connectingRef.current = false
        setConnecting(false)
      }
    }
  }

  /**
   * Abandons the pending approval so the Hub URL can change. Polling and late connect or status
   * results are ignored while it runs, and the approval stays visible until the extension confirms
   * removal. Both the visible approval and one an in-flight connect created are cancelled by code,
   * so unrelated approvals are kept. On failure the approval stays visible and status refreshes.
   */
  async function cancel() {
    if (cancelling) return
    const visible = pairing
    const inFlight = connectingRef.current ? connectRequest.current : null
    const repository = status?.repository
    generation.current += 1
    setCancelTarget(visible ?? null)
    setCancelling(true)
    setError("")
    setPollFailed(false)
    let requested: NonNullable<HubStatus["pairing"]> | null = null
    try {
      requested = inFlight ? await inFlight : null
      const codes = [...new Set([visible?.userCode, requested?.userCode])].filter(
        (code): code is string => Boolean(code),
      )
      const targets = codes.length ? codes : status?.hubOrigin ? [undefined] : []
      for (const userCode of targets)
        await request("/api/hub/pair/cancel", token, {
          method: "POST",
          body: JSON.stringify(userCode ? { userCode } : {}),
        })
    } catch (cause) {
      if (requested && repository)
        setStarted({
          repository,
          hubOrigin: new URL(requested.verificationUrl).origin,
          pairing: requested,
        })
      connectingRef.current = false
      setConnecting(false)
      setError(cause instanceof Error ? cause.message : String(cause))
      setCancelTarget(null)
      setCancelling(false)
      await onStatusChange().catch(() => undefined)
      throw cause
    }
    connectingRef.current = false
    setConnecting(false)
    setStarted(null)
    setCancelledUrls(
      [visible?.verificationUrl, requested?.verificationUrl].filter((url): url is string =>
        Boolean(url),
      ),
    )
    try {
      await onStatusChange()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setCancelTarget(null)
      setCancelling(false)
    }
  }

  function showAndConnect() {
    setOpen(true)
    if (status?.hubOrigin) void connect()
  }

  return {
    open,
    close: () => setOpen(false),
    show: () => setOpen(true),
    showAndConnect,
    connect,
    cancel,
    cancelling,
    connecting,
    error,
    pairing,
  }
}
