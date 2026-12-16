import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"

import {
  ANCHOR_RESOLUTION_SCHEMA,
  REVIEW_ANCHOR_SCHEMA,
  REVIEW_ROUTE_SCHEMA,
} from "@utils/review-anchor/schemas"
import type { AnchorResolution, ReviewAnchor } from "@utils/review-anchor/types"
import { copy } from "../en"
import type { Note } from "../types"

type Props = {
  frameRef?: RefObject<HTMLIFrameElement | null>
  prototypeUrl?: string
  previewUrl?: string
  notes: Note[]
  active?: boolean
  selectionShortcut: boolean
  annotating: boolean
  composing: boolean
  onSelect: (anchor: ReviewAnchor) => void
  onRoute: (route: string) => void
  onCancel: () => void
  onProblem: (message: string) => void
  onToggle: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function usePreviewSelection({
  frameRef,
  prototypeUrl,
  previewUrl,
  notes,
  active = true,
  selectionShortcut,
  annotating,
  composing,
  onSelect,
  onRoute,
  onCancel,
  onProblem,
  onToggle,
}: Props) {
  const frameUrl = previewUrl ?? prototypeUrl
  const [connection, setConnection] = useState<{ nonce: string; ready: boolean } | null>(null)
  const [resolutions, setResolutions] = useState<Map<number, AnchorResolution>>(new Map())
  const outage = useRef<{ frame: HTMLIFrameElement; url: string; unavailable: boolean } | null>(
    null,
  )
  const anchors = useMemo(
    () =>
      active
        ? notes.flatMap((note) => (note.anchor ? [{ id: note.id, anchor: note.anchor }] : []))
        : [],
    [active, notes],
  )
  const anchorKey = JSON.stringify(anchors)
  const anchorStateRef = useRef({ key: anchorKey, anchors })
  const resolvedAnchorKeyRef = useRef<string | null>(null)
  useEffect(() => {
    anchorStateRef.current = { key: anchorKey, anchors }
  }, [anchorKey, anchors])
  const receiveSelection = useEffectEvent((value: unknown) => {
    if (!active || !annotating || composing) return
    const anchor = REVIEW_ANCHOR_SCHEMA.safeParse(value)
    if (anchor.success) {
      onSelect(anchor.data)
    } else {
      onCancel()
      onProblem(copy.previewUnavailable)
    }
  })
  const toggleSelection = useEffectEvent((frame: HTMLIFrameElement) => {
    if (
      selectionShortcut &&
      document.activeElement === frame &&
      navigator.userActivation?.isActive === true
    )
      onToggle()
  })
  const send = useCallback(
    (type: string, payload: Record<string, unknown> = {}) => {
      if (!frameUrl || !connection || !frameRef?.current?.contentWindow) return
      frameRef.current.contentWindow.postMessage(
        { type, nonce: connection.nonce, ...payload },
        new URL(frameUrl).origin,
      )
    },
    [connection, frameRef, frameUrl],
  )

  useEffect(() => {
    const frame = frameRef?.current
    if (!frame || !frameUrl) return
    if (outage.current?.frame !== frame || outage.current.url !== frameUrl)
      outage.current = { frame, url: frameUrl, unavailable: false }
    const currentOutage = outage.current
    const origin = new URL(frameUrl).origin
    let nonce = crypto.randomUUID()
    let lastResponse = Date.now()
    function responded() {
      lastResponse = Date.now()
    }
    function reportUnavailable() {
      if (currentOutage.unavailable) return
      currentOutage.unavailable = true
      setConnection({ nonce, ready: false })
      setResolutions(new Map())
      onCancel()
      onProblem(copy.bridgeUnavailable)
    }
    function requestState() {
      frame?.contentWindow?.postMessage({ type: "replica:canvas:request-ready", nonce }, origin)
      if (active) {
        const currentAnchors = anchorStateRef.current
        frame?.contentWindow?.postMessage(
          { type: "replica:canvas:resolve", nonce, anchors: currentAnchors.anchors },
          origin,
        )
        resolvedAnchorKeyRef.current = currentAnchors.key
      }
    }
    function loaded() {
      nonce = crypto.randomUUID()
      responded()
      currentOutage.unavailable = false
      setConnection({ nonce, ready: false })
      setResolutions(new Map())
      onCancel()
      requestState()
    }
    function receive(event: MessageEvent<unknown>) {
      const data = event.data
      if (
        event.source !== frame?.contentWindow ||
        event.origin !== origin ||
        !isRecord(data) ||
        data.nonce !== nonce
      )
        return
      if (data.type === "replica:canvas:ready") {
        const route = REVIEW_ROUTE_SCHEMA.safeParse(data.route)
        if (data.protocolVersion !== 1 || data.improvementSelection !== true || !route.success) {
          reportUnavailable()
          return
        }
        responded()
        currentOutage.unavailable = false
        setConnection((previous) =>
          previous?.nonce === nonce && previous.ready ? previous : { nonce, ready: true },
        )
        onRoute(route.data.pathname + route.data.search + route.data.hash)
      } else if (data.type === "replica:canvas:selected") {
        if (REVIEW_ANCHOR_SCHEMA.safeParse(data.anchor).success) responded()
        receiveSelection(data.anchor)
      } else if (data.type === "replica:canvas:selection-toggle-requested") {
        toggleSelection(frame)
      } else if (data.type === "replica:canvas:resolved" && Array.isArray(data.results)) {
        const next = new Map<number, AnchorResolution>()
        for (const result of data.results) {
          if (!isRecord(result)) continue
          const parsed = ANCHOR_RESOLUTION_SCHEMA.safeParse({
            commentId: result.id,
            status: "resolved",
            point: { x: result.x, y: result.y },
            rect: result.rect ?? { x: result.x, y: result.y, width: 1, height: 1 },
          })
          if (parsed.success) next.set(parsed.data.commentId, parsed.data)
        }
        if (next.size === data.results.length) responded()
        setResolutions(next)
      } else if (
        data.type === "replica:canvas:selection-failed" ||
        data.type === "replica:canvas:bridge-error"
      ) {
        if (typeof data.reason !== "string") return
        responded()
        onCancel()
        onProblem(data.reason === "area-too-small" ? copy.regionSmall : copy.bridgeUnavailable)
      } else if (data.type === "replica:canvas:selection-cancelled") {
        if (typeof data.reason !== "string") return
        responded()
        if (data.reason !== "command") onCancel()
      } else if (data.type === "replica:canvas:conversation-dismiss-requested") {
        responded()
        window.dispatchEvent(new Event("replica:review-dismiss"))
      }
    }
    frame.addEventListener("load", loaded)
    window.addEventListener("message", receive)
    setConnection({ nonce, ready: false })
    requestState()
    const interval = window.setInterval(() => {
      if (Date.now() - lastResponse > 20_000) {
        reportUnavailable()
      }
      requestState()
    }, 2_000)
    return () => {
      frame.removeEventListener("load", loaded)
      window.removeEventListener("message", receive)
      window.clearInterval(interval)
      if (active) {
        frame.contentWindow?.postMessage({ type: "replica:canvas:cancel-selection", nonce }, origin)
        frame.contentWindow?.postMessage({ type: "replica:canvas:clear-selection", nonce }, origin)
        frame.contentWindow?.postMessage(
          { type: "replica:canvas:resolve", nonce, anchors: [] },
          origin,
        )
      }
      frame.contentWindow?.postMessage(
        { type: "replica:canvas:request-ready", nonce, selectionShortcut: false },
        origin,
      )
    }
  }, [active, frameRef, frameUrl, onCancel, onProblem, onRoute])

  useEffect(() => {
    const frame = frameRef?.current
    if (!connection || !frame || !frameUrl) return
    frame.contentWindow?.postMessage(
      { type: "replica:canvas:request-ready", nonce: connection.nonce, selectionShortcut },
      new URL(frameUrl).origin,
    )
  }, [connection, frameRef, frameUrl, selectionShortcut])

  useEffect(() => {
    if (!active || !connection?.ready || resolvedAnchorKeyRef.current === anchorKey) return
    send("replica:canvas:resolve", { anchors })
    resolvedAnchorKeyRef.current = anchorKey
  }, [active, anchorKey, anchors, connection?.ready, send])

  useEffect(() => {
    if (!active || !connection?.ready) return
    if (annotating && !composing) send("replica:canvas:select", { mode: "improvement" })
    else send("replica:canvas:cancel-selection")
    if (!composing) send("replica:canvas:clear-selection")
  }, [active, annotating, composing, connection?.ready, send])

  return { ready: connection?.ready === true, resolutions }
}
