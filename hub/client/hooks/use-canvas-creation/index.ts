import { useEffect, useLayoutEffect, useRef, useState } from "react"

import type { HubStatus } from "@utils/prototype-canvas/types"
import { request } from "@utils/prototype-canvas-request"
import type { CreationCatalog, CreationInput } from "@utils/prototype-creation/types"

import { catalogSchema } from "./constants"

export function useCanvasCreation(token: string, status: HubStatus | null) {
  const [catalog, setCatalog] = useState<CreationCatalog>({ kind: "loading" })
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState("")
  const sending = useRef(false)
  const connected = status?.state === "connected" || status?.state === "undiscovered"
  const identity = `${token}:${status?.hubOrigin}:${status?.repository}:${status?.branch}`
  const currentIdentity = useRef(identity)
  const [feedbackIdentity, setFeedbackIdentity] = useState(identity)
  // A new Hub or checkout must not show the previous checkout's submission result.
  if (feedbackIdentity !== identity) {
    setFeedbackIdentity(identity)
    setSent(false)
    setError("")
  }
  const state = status?.state
  const message = status?.message

  useLayoutEffect(() => {
    currentIdentity.current = identity
  }, [identity])

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      if (!state) {
        setCatalog({ kind: "loading" })
        return
      }
      if (!connected) {
        setCatalog({
          kind: "disconnected",
          message: ["unavailable", "denied"].includes(state) ? message : undefined,
        })
        return
      }
      setCatalog({ kind: "loading" })
      try {
        const data = catalogSchema.parse(
          await request<unknown>("/api/prototypes/new", token, { signal: controller.signal }),
        )
        if (!controller.signal.aborted) setCatalog({ kind: "ready", data })
      } catch (cause) {
        if (!controller.signal.aborted)
          setCatalog({
            kind: "failed",
            message: cause instanceof Error ? cause.message : String(cause),
          })
      }
    }
    void load()
    return () => controller.abort()
  }, [connected, identity, revision, token, state, message])

  return {
    catalog,
    busy,
    sent,
    error,
    onChange: () => {
      setSent(false)
      setError("")
    },
    onRetry: () => setRevision((value) => value + 1),
    onSubmit: async (input: CreationInput) => {
      if (sending.current || catalog.kind !== "ready" || !connected) return
      sending.current = true
      setBusy(true)
      setSent(false)
      setError("")
      const submittedIdentity = identity
      try {
        await request("/api/prototypes/new", token, {
          method: "POST",
          body: JSON.stringify(input),
        })
        if (currentIdentity.current === submittedIdentity) setSent(true)
      } catch (cause) {
        if (currentIdentity.current === submittedIdentity)
          setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        sending.current = false
        setBusy(false)
      }
    },
  }
}
