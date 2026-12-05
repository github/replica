import { useEffect, useEffectEvent, useRef, useState } from "react"

import { request } from "@utils/prototype-canvas-request"
import { copy } from "../en"
import type { Note } from "../types"

type SavedNotes = {
  identity: string
  revision: number
  notes: Note[]
  syncError: string | null
  syncErrorKind?: "branch-undiscovered" | null
  syncErrorTransient?: boolean
  activeBatch: string | null
  profileError?: string | null
}

const idleRefreshIntervalMs = 30_000

function selectedNoteKey(value: unknown): string | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    !("revision" in value) ||
    typeof value.id !== "number" ||
    typeof value.revision !== "number"
  )
    return null
  return `${value.id}:${value.revision}`
}

export function useSavedNotes(
  token: string | undefined,
  {
    slowIdlePolling = false,
    notesVisible = true,
  }: { slowIdlePolling?: boolean; notesVisible?: boolean } = {},
) {
  const [state, setState] = useState<SavedNotes | null>(null)
  const [error, setError] = useState("")
  const [refreshErrors, setRefreshErrors] = useState({ read: "", sync: "" })
  const [busy, setBusy] = useState(false)
  const current = useRef<SavedNotes | null>(null)
  const pending = useRef(false)
  const backgroundSync = useRef<Promise<void> | null>(null)
  const mounted = useRef(false)
  const generation = useRef(0)
  const readFailures = useRef(0)
  const syncFailures = useRef(0)

  const shouldDelayIdleRefresh = useEffectEvent(
    () =>
      slowIdlePolling &&
      !current.current?.activeBatch &&
      !(notesVisible && current.current?.notes.length),
  )

  function accept(value: SavedNotes, background = false) {
    if (!mounted.current) return
    const sameIdentity = current.current?.identity === value.identity
    if (current.current && !sameIdentity) syncFailures.current = 0
    if (
      background &&
      value.syncErrorTransient &&
      value.syncError &&
      current.current &&
      sameIdentity &&
      !current.current.syncError &&
      syncFailures.current < 2
    )
      value = { ...value, syncError: null }
    current.current = value
    setState(value)
  }

  useEffect(() => {
    if (!token) return
    mounted.current = true
    let cancelled = false
    let refreshing = false
    let lastSync = 0
    let nextIdleRefresh = 0
    async function refresh() {
      if (pending.current || refreshing) return
      const now = performance.now()
      if (now < nextIdleRefresh && shouldDelayIdleRefresh()) return
      nextIdleRefresh = now + idleRefreshIntervalMs
      refreshing = true
      const started = generation.current
      function isCurrentRead() {
        return !cancelled && !pending.current && started === generation.current
      }
      try {
        const value = await request<SavedNotes>("/api/improvement-notes", token!)
        if (!isCurrentRead()) return
        readFailures.current = 0
        setRefreshErrors((previous) => ({ ...previous, read: "" }))
        accept(value, true)
        if (Date.now() - lastSync > 15_000) {
          lastSync = Date.now()
          const syncing = request<SavedNotes>("/api/improvement-notes/sync", token!, {
            method: "POST",
            body: JSON.stringify({ identity: value.identity, revision: value.revision }),
          })
            .then((value) => {
              if (!cancelled) {
                if (value.syncError && value.syncErrorTransient) syncFailures.current += 1
                else syncFailures.current = 0
                setRefreshErrors((previous) => ({ ...previous, sync: "" }))
                accept(value, true)
              }
            })
            .catch((problem: unknown) => {
              if (!cancelled) {
                syncFailures.current += 1
                const accessDenied =
                  problem instanceof Error &&
                  "statusCode" in problem &&
                  (problem.statusCode === 401 || problem.statusCode === 403)
                if (accessDenied) {
                  current.current = null
                  setState(null)
                  setError("")
                }
                if (accessDenied || syncFailures.current >= 2)
                  setRefreshErrors((previous) => ({
                    ...previous,
                    sync: problem instanceof Error ? problem.message : String(problem),
                  }))
              }
              throw problem
            })
          backgroundSync.current = syncing
          try {
            await syncing
          } catch {
            // Foreground actions waiting for the sync receive the original failure.
          } finally {
            if (backgroundSync.current === syncing) backgroundSync.current = null
          }
        }
      } catch (problem) {
        if (isCurrentRead()) {
          readFailures.current += 1
          const forbidden =
            problem instanceof Error &&
            "statusCode" in problem &&
            (problem.statusCode === 401 || problem.statusCode === 403)
          if (forbidden) {
            current.current = null
            setState(null)
            setError("")
          }
          if (!current.current || forbidden || readFailures.current >= 2)
            setRefreshErrors((previous) => ({
              ...previous,
              read: problem instanceof Error ? problem.message : String(problem),
            }))
        }
      } finally {
        refreshing = false
      }
    }
    void refresh()
    const interval = window.setInterval(() => void refresh(), 3000)
    return () => {
      mounted.current = false
      cancelled = true
      window.clearInterval(interval)
    }
  }, [token])

  async function change(operation: string, input: Record<string, unknown> = {}): Promise<boolean> {
    if (!token || !current.current || pending.current) return false
    const identity = current.current.identity
    const selectedIds =
      operation === "fix" && Array.isArray(input.noteIds)
        ? new Set(
            input.noteIds
              .map((item: unknown) => selectedNoteKey(item))
              .filter((key): key is string => key !== null),
          )
        : null
    const requestedWork = current.current.notes
      .filter((note) => note.status === "open")
      .filter((note) => selectedIds === null || selectedIds.has(`${note.id}:${note.revision}`))
      .map((note) => `${note.id}:${note.revision}`)
      .sort()
      .join(",")
    pending.current = true
    generation.current++
    setBusy(true)
    setError("")
    try {
      await backgroundSync.current
      if (!mounted.current) return false
      if (!current.current || current.current.identity !== identity)
        throw new Error(copy.branchChanged)
      if (
        operation === "fix" &&
        current.current.notes
          .filter((note) => note.status === "open")
          .filter((note) => selectedIds === null || selectedIds.has(`${note.id}:${note.revision}`))
          .map((note) => `${note.id}:${note.revision}`)
          .sort()
          .join(",") !== requestedWork
      )
        throw new Error(copy.workChanged)
      const value = await request<SavedNotes>(
        operation === "fix" ? "/api/improvement-notes/fix" : "/api/improvement-notes",
        token,
        {
          method: "POST",
          body: JSON.stringify({
            identity: current.current.identity,
            revision: current.current.revision,
            operation,
            ...input,
          }),
        },
      )
      accept(value)
      return true
    } catch (problem) {
      if (mounted.current) setError(problem instanceof Error ? problem.message : String(problem))
      return false
    } finally {
      pending.current = false
      if (mounted.current) setBusy(false)
    }
  }

  async function capture(): Promise<{ identity: string; sourceId: string } | null> {
    if (!token) return null
    setError("")
    try {
      return await request("/api/improvement-notes/capture", token, { method: "POST" })
    } catch (problem) {
      setError(
        `${problem instanceof Error ? problem.message : String(problem)} ${copy.sourceUnavailable}`,
      )
      return null
    }
  }

  return {
    state,
    error: error || refreshErrors.read || refreshErrors.sync,
    busy,
    change,
    capture,
  }
}
