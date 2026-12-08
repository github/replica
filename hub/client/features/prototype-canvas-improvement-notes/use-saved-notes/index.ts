import { useEffect, useEffectEvent, useRef, useState } from "react"

import { request } from "@utils/prototype-canvas-request"
import { copy } from "../en"
import type { Note } from "../types"

type SavedNotes = {
  identity: string
  revision: number
  notes: Note[]
  syncError: string | null
  syncErrorKind?: "branch-undiscovered" | "local-only" | null
  syncErrorTransient?: boolean
  activeBatch: string | null
  profileError?: string | null
  interruptedNoteIds?: number[]
}

type SelectedNote = { id: number; revision: number }

const stalePanelMessage = "These notes changed in another panel. Reload before making changes."

function isStalePanel(problem: unknown) {
  return (
    problem instanceof Error &&
    "statusCode" in problem &&
    problem.statusCode === 409 &&
    problem.message === stalePanelMessage
  )
}

const idleRefreshIntervalMs = 30_000

function selectedNote(value: unknown): SelectedNote | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("id" in value) ||
    !("revision" in value) ||
    typeof value.id !== "number" ||
    typeof value.revision !== "number"
  )
    return null
  return { id: value.id, revision: value.revision }
}

function noteKey(note: SelectedNote) {
  return `${note.id}:${note.revision}`
}

export function useSavedNotes(
  token: string | undefined,
  {
    slowIdlePolling = false,
    notesVisible = true,
    scope,
  }: { slowIdlePolling?: boolean; notesVisible?: boolean; scope?: string | null } = {},
) {
  const [state, setState] = useState<SavedNotes | null>(null)
  const [error, setError] = useState("")
  const [refreshErrors, setRefreshErrors] = useState({ read: "", sync: "" })
  const [busy, setBusy] = useState(false)
  const current = useRef<SavedNotes | null>(null)
  const pending = useRef(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const queued = useRef(0)
  const capturedFixes = useRef(new Set<string>())
  const backgroundSync = useRef<Promise<void> | null>(null)
  const mounted = useRef(false)
  const generation = useRef(0)
  const readFailures = useRef(0)
  const syncFailures = useRef(0)
  // An unknown scope is still loading; only a change between known Hubs reloads Notes early.
  const [knownScope, setKnownScope] = useState(scope)
  const [scopeGeneration, setScopeGeneration] = useState(0)
  if (scope !== undefined && scope !== knownScope) {
    setKnownScope(scope)
    if (knownScope !== undefined) setScopeGeneration((value) => value + 1)
  }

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
    // A different Hub can select a different notes record, so reload without the idle delay.
  }, [token, scopeGeneration])

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    if (!queued.current) capturedFixes.current.clear()
    queued.current++
    pending.current = true
    generation.current++
    setBusy(true)
    const run = queue.current.then(task)
    queue.current = run
      .catch(() => undefined)
      .finally(() => {
        queued.current--
        if (queued.current) return
        pending.current = false
        if (mounted.current) setBusy(false)
      })
    return run
  }

  function performChange(
    operation: string,
    input: Record<string, unknown> = {},
    fixCreated = false,
  ) {
    if (!token || !current.current) return Promise.resolve({ changed: false, fixStarted: false })
    const identity = current.current.identity
    const selected = Array.isArray(input.noteIds) ? input.noteIds.map(selectedNote) : null
    if (operation === "fix" && selected?.some((note) => note === null)) {
      setError(copy.workChanged)
      return Promise.resolve({ changed: false, fixStarted: false })
    }
    const requestedWork =
      operation !== "fix"
        ? []
        : selected
          ? selected.filter((note): note is SelectedNote => note !== null)
          : current.current.notes
              .filter((note) => note.status === "open")
              .map(({ id, revision }) => ({ id, revision }))
    setError("")
    return enqueue(() => runChange(operation, input, fixCreated, identity, requestedWork))
  }

  async function runChange(
    operation: string,
    input: Record<string, unknown>,
    fixCreated: boolean,
    identity: string,
    requestedWork: SelectedNote[],
  ) {
    let changed = false
    if (!token || !mounted.current) return { changed, fixStarted: false }
    try {
      await backgroundSync.current
      if (!mounted.current) return { changed, fixStarted: false }
      if (!current.current || current.current.identity !== identity)
        throw new Error(copy.branchChanged)
      let fixInput = input
      if (operation === "fix") {
        const remaining = requestedWork.filter((note) => !capturedFixes.current.has(noteKey(note)))
        if (requestedWork.length && !remaining.length) return { changed, fixStarted: false }
        if (
          !remaining.length ||
          remaining.some(
            (selected) =>
              !current.current!.notes.some(
                (note) =>
                  note.id === selected.id &&
                  note.revision === selected.revision &&
                  note.status === "open",
              ),
          )
        )
          throw new Error(copy.workChanged)
        fixInput = {
          ...input,
          noteIds: remaining,
          scope: Array.isArray(input.noteIds) ? "selected" : "all",
        }
      }
      let previousIds = new Set(current.current.notes.map((note) => note.id))
      function send() {
        return request<SavedNotes>(
          operation === "fix" ? "/api/improvement-notes/fix" : "/api/improvement-notes",
          token!,
          {
            method: "POST",
            body: JSON.stringify({
              identity: current.current!.identity,
              revision: current.current!.revision,
              operation,
              ...fixInput,
            }),
          },
        )
      }
      let value: SavedNotes
      try {
        value = await send()
      } catch (problem) {
        if (operation !== "create" || !isStalePanel(problem)) throw problem
        // A new note only appends, so another panel's write must not discard it.
        accept(await request<SavedNotes>("/api/improvement-notes", token))
        if (!current.current || current.current.identity !== identity)
          throw new Error(copy.branchChanged, { cause: problem })
        previousIds = new Set(current.current.notes.map((note) => note.id))
        value = await send()
      }
      accept(value)
      changed = true
      if (operation === "fix")
        requestedWork.forEach((note) => capturedFixes.current.add(noteKey(note)))
      if (fixCreated) {
        const created = value.notes.filter((note) => !previousIds.has(note.id))
        if (created.length !== 1) throw new Error(copy.createdNoteUnavailable)
        const note = created[0]!
        const fixed = await request<SavedNotes>("/api/improvement-notes/fix", token, {
          method: "POST",
          body: JSON.stringify({
            identity: value.identity,
            revision: value.revision,
            noteIds: [{ id: note.id, revision: note.revision }],
          }),
        })
        accept(fixed)
      }
      return { changed, fixStarted: fixCreated }
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : String(problem)
      if (mounted.current)
        setError(
          (operation === "fix" || fixCreated) && message === stalePanelMessage
            ? copy.workChanged
            : message,
        )
      return { changed, fixStarted: false }
    }
  }

  async function change(operation: string, input: Record<string, unknown> = {}) {
    return (await performChange(operation, input)).changed
  }

  // Return the interrupted notes to active, then fix exactly those notes as a new, approved batch.
  async function resume() {
    const ids = current.current?.interruptedNoteIds ?? []
    if (!ids.length) return false
    for (const id of ids) {
      const note = current.current?.notes.find((item) => item.id === id)
      if (!note) continue
      const returned = await performChange("status", {
        id: note.id,
        expectedNoteRevision: note.revision,
        status: "open",
      })
      if (!returned.changed) return false
    }
    const reopened = ids.flatMap((id) => {
      const note = current.current?.notes.find((item) => item.id === id && item.status === "open")
      return note ? [{ id: note.id, revision: note.revision }] : []
    })
    if (!reopened.length) return false
    return (await performChange("fix", { noteIds: reopened })).changed
  }

  async function createAndFix(input: Record<string, unknown>) {
    return performChange("create", input, true)
  }

  async function capture() {
    if (!token) return { source: null, error: "" }
    try {
      const source = await request<{ identity: string; sourceId: string }>(
        "/api/improvement-notes/capture",
        token,
        { method: "POST" },
      )
      return { source, error: "" }
    } catch (problem) {
      const message = problem instanceof Error ? problem.message : String(problem)
      return { source: null, error: `${message} ${copy.sourceUnavailable}` }
    }
  }

  // Reads the checkout's branch now without replacing notes; undefined if unconfirmed.
  async function readIdentity() {
    if (!token) return undefined
    try {
      return (await request<SavedNotes>("/api/improvement-notes", token)).identity
    } catch (problem) {
      if (mounted.current) setError(problem instanceof Error ? problem.message : String(problem))
      return undefined
    }
  }

  // Reads the checkout's branch behind queued changes and background sync, so an older read
  // cannot replace newer notes; undefined if unconfirmed.
  function confirmIdentity() {
    if (!token) return Promise.resolve(undefined)
    return enqueue(async () => {
      try {
        await backgroundSync.current
      } catch {
        // The read below reports the current access and branch.
      }
      if (!mounted.current) return undefined
      try {
        const value = await request<SavedNotes>("/api/improvement-notes", token)
        accept(value)
        return value.identity
      } catch (problem) {
        if (!mounted.current) return undefined
        if (
          problem instanceof Error &&
          "statusCode" in problem &&
          (problem.statusCode === 401 || problem.statusCode === 403)
        ) {
          current.current = null
          setState(null)
        }
        setError(problem instanceof Error ? problem.message : String(problem))
        return undefined
      }
    })
  }

  return {
    state,
    error: error || refreshErrors.read || refreshErrors.sync,
    busy,
    change,
    createAndFix,
    resume,
    capture,
    readIdentity,
    confirmIdentity,
  }
}
