import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { useSavedNotes } from "."

function stubNotesFetch(readState: () => unknown) {
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(Response.json(readState())))
  vi.stubGlobal("fetch", fetch)
  return () =>
    fetch.mock.calls.filter(
      ([path, options]) =>
        path === "/api/improvement-notes" && (options?.method ?? "GET") === "GET",
    ).length
}

describe("useSavedNotes()", () => {
  it.each([
    { mode: "default", options: undefined, interval: 3000 },
    { mode: "Windows", options: { slowIdlePolling: true, notesVisible: true }, interval: 30_000 },
  ])(
    "loads empty Notes immediately and polls at the $mode cadence",
    async ({ options, interval }) => {
      vi.useFakeTimers()
      const state = {
        identity: "notes",
        revision: 1,
        notes: [],
        syncError: null,
        activeBatch: null,
      }
      const reads = stubNotesFetch(() => state)
      const view = renderHook(() => useSavedNotes("local", options))
      try {
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(view.result.current.state).toEqual(state)
        expect(reads()).toBe(1)

        await act(() => vi.advanceTimersByTimeAsync(interval - 1))
        expect(reads()).toBe(1)
        await act(() => vi.advanceTimersByTimeAsync(1))
        expect(reads()).toBe(2)
        await act(() => vi.advanceTimersByTimeAsync(interval))
        expect(reads()).toBe(3)
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    },
  )

  it("polls hidden Notes quickly during a batch and slows until Notes are shown again", async () => {
    vi.useFakeTimers()
    let state: NonNullable<ReturnType<typeof useSavedNotes>["state"]> = {
      identity: "notes",
      revision: 1,
      notes: [
        {
          id: 1,
          localId: "original",
          revision: 1,
          kind: "improvement_note",
          author: "local",
          body: "Polish the save button",
          route: "/",
          target: "Save",
          selector: "#save",
          rect: { x: 1, y: 1, width: 10, height: 10 },
          thread: { originalStatus: "sent", messages: [] },
          status: "sent",
          sync: "synced",
        },
      ],
      syncError: null,
      activeBatch: "batch",
    }
    const reads = stubNotesFetch(() => state)
    const view = renderHook(
      ({ notesVisible }) => useSavedNotes("local", { slowIdlePolling: true, notesVisible }),
      { initialProps: { notesVisible: false } },
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(reads()).toBe(1)

      state = { ...state, revision: 2, activeBatch: null }
      await act(() => vi.advanceTimersByTimeAsync(2999))
      expect(reads()).toBe(1)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(reads()).toBe(2)
      expect(view.result.current.state?.activeBatch).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(29_999))
      expect(reads()).toBe(2)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(reads()).toBe(3)

      view.rerender({ notesVisible: true })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(reads()).toBe(3)
      state = { ...state, identity: "other-branch", revision: 1, notes: [] }
      await act(() => vi.advanceTimersByTimeAsync(2999))
      expect(reads()).toBe(3)
      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(reads()).toBe(4)
      expect(view.result.current.state).toEqual(state)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reloads hidden Notes as soon as the selected Hub changes", async () => {
    vi.useFakeTimers()
    let state = {
      identity: "first-hub-notes",
      revision: 1,
      notes: [],
      syncError: null,
      activeBatch: null,
    }
    const reads = stubNotesFetch(() => state)
    const view = renderHook(
      ({ hub }: { hub?: string }) =>
        useSavedNotes("local", { slowIdlePolling: true, notesVisible: false, scope: hub }),
      { initialProps: {} },
    )
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(reads()).toBe(1)
      view.rerender({ hub: "https://first.example.com" })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(reads()).toBe(1)
      state = { ...state, identity: "second-hub-notes" }
      view.rerender({ hub: "https://second.example.com" })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(reads()).toBe(2)
      expect(view.result.current.state?.identity).toBe("second-hub-notes")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("saves before fixing only the new note and queues later mutations behind both requests", async () => {
    vi.useFakeTimers()
    const note = { id: 99, revision: 1, status: "open", body: "Existing request" }
    const state = {
      identity: "notes",
      revision: 3,
      notes: [note],
      syncError: null,
      activeBatch: null,
    }
    const created = { ...note, id: 7, revision: 4, body: "New request" }
    const saved = { ...state, revision: 9, notes: [created, note] }
    let releaseSave: ((response: Response) => void) | undefined
    let releaseFix: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      if (path.endsWith("/fix"))
        return new Promise<Response>((resolve) => {
          releaseFix = resolve
        })
      if (path === "/api/improvement-notes" && options?.method === "POST")
        return new Promise<Response>((resolve) => {
          releaseSave = resolve
        })
      return Promise.resolve(Response.json(state))
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let changed: ReturnType<typeof view.result.current.createAndFix> | undefined
      let later: Promise<boolean> | undefined
      act(() => {
        changed = view.result.current.createAndFix({ body: "New request" })
        later = view.result.current.change("create", { body: "Later request" })
      })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.busy).toBe(true)
      expect(releaseFix).toBeUndefined()
      await act(async () => {
        if (!releaseSave) throw new Error("Expected a pending save.")
        releaseSave(Response.json(saved))
        await vi.advanceTimersByTimeAsync(0)
      })
      function writes() {
        return fetch.mock.calls.filter(
          ([path, options]) => options?.method === "POST" && !path.endsWith("/sync"),
        )
      }
      expect(writes().map(([path]) => path)).toEqual([
        "/api/improvement-notes",
        "/api/improvement-notes/fix",
      ])
      const body = writes()[1]?.[1]?.body
      if (typeof body !== "string") throw new Error("Expected a serialized scoped fix.")
      expect(JSON.parse(body)).toEqual({
        identity: saved.identity,
        revision: saved.revision,
        noteIds: [{ id: created.id, revision: created.revision }],
      })
      const fixed = { ...saved, revision: 10, activeBatch: "batch" }
      await act(async () => {
        if (!releaseFix) throw new Error("Expected a pending scoped fix.")
        releaseFix(Response.json(fixed))
        expect(await changed).toEqual({ changed: true, fixStarted: true })
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(writes().map(([path]) => path)).toEqual([
        "/api/improvement-notes",
        "/api/improvement-notes/fix",
        "/api/improvement-notes",
      ])
      const laterBody = writes()[2]?.[1]?.body
      if (typeof laterBody !== "string") throw new Error("Expected a serialized later save.")
      expect(JSON.parse(laterBody)).toMatchObject({ revision: 10, body: "Later request" })
      expect(view.result.current.busy).toBe(true)
      await act(async () => {
        releaseSave?.(Response.json({ ...fixed, revision: 11 }))
        expect(await later).toBe(true)
      })
      expect(view.result.current.busy).toBe(false)
      expect(view.result.current.state?.notes.find(({ id }) => id === 99)).toEqual(note)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each(["save", "fix"])(
    "keeps recoverable state and reports a failed create-and-fix %s",
    async (failure) => {
      vi.useFakeTimers()
      const state = {
        identity: "notes",
        revision: 0,
        notes: [],
        syncError: null,
        activeBatch: null,
      }
      const saved = {
        ...state,
        revision: 1,
        notes: [{ id: 1, revision: 1, body: "Keep this request", status: "open" }],
      }
      const fetch = vi.fn((path: string, options?: RequestInit) => {
        if (path.endsWith("/fix"))
          return Promise.resolve(Response.json({ error: "Fix could not start." }, { status: 409 }))
        if (path === "/api/improvement-notes" && options?.method === "POST")
          return Promise.resolve(
            failure === "save"
              ? Response.json({ error: "Save failed." }, { status: 503 })
              : Response.json(saved),
          )
        return Promise.resolve(Response.json(state))
      })
      vi.stubGlobal("fetch", fetch)
      const view = renderHook(() => useSavedNotes("local"))
      try {
        await act(() => vi.advanceTimersByTimeAsync(0))
        await act(async () => {
          expect(await view.result.current.createAndFix({ body: "Keep this request" })).toEqual({
            changed: failure !== "save",
            fixStarted: false,
          })
        })
        expect(view.result.current.state).toEqual(failure === "save" ? state : saved)
        expect(view.result.current.error).toBe(
          failure === "save" ? "Save failed." : "Fix could not start.",
        )
        expect(view.result.current.busy).toBe(false)
        expect(fetch.mock.calls.filter(([path]) => path.endsWith("/fix"))).toHaveLength(
          failure === "save" ? 0 : 1,
        )
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    },
  )

  it("fixes only the work captured by a click queued behind a different mutation", async () => {
    vi.useFakeTimers()
    const note = { id: 1, revision: 1, status: "open" }
    const state = {
      identity: "notes",
      revision: 1,
      notes: [note],
      syncError: null,
      activeBatch: null,
    }
    let releaseMutation: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      if (path === "/api/improvement-notes" && options?.method === "POST")
        return new Promise<Response>((resolve) => {
          releaseMutation = resolve
        })
      return Promise.resolve(Response.json(state))
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let mutation: Promise<boolean> | undefined
      let fix: Promise<boolean> | undefined
      act(() => {
        mutation = view.result.current.change("create", { body: "Later work" })
        fix = view.result.current.change("fix")
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
        if (!releaseMutation) throw new Error("Expected pending mutation.")
        releaseMutation(Response.json({ ...state, revision: 2, notes: [note, { ...note, id: 2 }] }))
        expect(await mutation).toBe(true)
        expect(await fix).toBe(true)
      })
      const request = fetch.mock.calls.find(([path]) => path.endsWith("/fix"))
      if (typeof request?.[1]?.body !== "string") throw new Error("Expected a serialized fix.")
      expect(JSON.parse(request[1].body)).toMatchObject({
        revision: 2,
        scope: "all",
        noteIds: [{ id: 1, revision: 1 }],
      })
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("omits only work captured by an earlier fix from the queued click", async () => {
    vi.useFakeTimers()
    const first = { id: 1, revision: 1, status: "open" }
    const second = { id: 2, revision: 1, status: "open" }
    const state = {
      identity: "notes",
      revision: 1,
      notes: [first, second],
      syncError: null,
      activeBatch: null,
    }
    let releaseFix: ((response: Response) => void) | undefined
    let fixes = 0
    const fetch = vi.fn<(path: string, options?: RequestInit) => Promise<Response>>((path) => {
      if (path.endsWith("/fix") && ++fixes === 1)
        return new Promise<Response>((resolve) => {
          releaseFix = resolve
        })
      return Promise.resolve(Response.json(state))
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let firstFix: Promise<boolean> | undefined
      let queuedFix: Promise<boolean> | undefined
      act(() => {
        firstFix = view.result.current.change("fix", { noteIds: [{ id: 1, revision: 1 }] })
        queuedFix = view.result.current.change("fix")
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
        if (!releaseFix) throw new Error("Expected pending fix.")
        releaseFix(
          Response.json({
            ...state,
            revision: 2,
            notes: [{ ...first, revision: 2, status: "sent" }, second, { ...first, id: 3 }],
            activeBatch: "batch",
          }),
        )
        expect(await firstFix).toBe(true)
        expect(await queuedFix).toBe(true)
      })
      const requests = fetch.mock.calls.filter(([path]) => path.endsWith("/fix"))
      expect(requests).toHaveLength(2)
      const body = requests[1]?.[1]?.body
      if (typeof body !== "string") throw new Error("Expected a serialized fix.")
      expect(JSON.parse(body)).toMatchObject({
        scope: "all",
        noteIds: [{ id: 2, revision: 1 }],
      })
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reports a stale queued fix rather than silently dropping changed work", async () => {
    vi.useFakeTimers()
    const note = { id: 1, revision: 1, status: "open" }
    const state = {
      identity: "notes",
      revision: 1,
      notes: [note],
      syncError: null,
      activeBatch: null,
    }
    let releaseMutation: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      if (path === "/api/improvement-notes" && options?.method === "POST")
        return new Promise<Response>((resolve) => {
          releaseMutation = resolve
        })
      return Promise.resolve(Response.json(state))
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let mutation: Promise<boolean> | undefined
      let fix: Promise<boolean> | undefined
      act(() => {
        mutation = view.result.current.change("follow-up", { id: 1, body: "New work" })
        fix = view.result.current.change("fix", { noteIds: [{ id: 1, revision: 1 }] })
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
        if (!releaseMutation) throw new Error("Expected pending mutation.")
        releaseMutation(Response.json({ ...state, revision: 2, notes: [{ ...note, revision: 2 }] }))
        expect(await mutation).toBe(true)
        expect(await fix).toBe(false)
      })
      expect(fetch.mock.calls.some(([path]) => path.endsWith("/fix"))).toBe(false)
      expect(view.result.current.error).toMatch(/improvements changed/i)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("keeps notes and offers a retry when another panel changes them before a fix", async () => {
    vi.useFakeTimers()
    const state = {
      identity: "notes",
      revision: 1,
      notes: [{ id: 1, revision: 1, status: "open" }],
      syncError: null,
      activeBatch: null,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        Promise.resolve(
          path.endsWith("/fix")
            ? Response.json(
                { error: "These notes changed in another panel. Reload before making changes." },
                { status: 409 },
              )
            : Response.json(state),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      await act(async () => {
        expect(await view.result.current.change("fix")).toBe(false)
      })
      expect(view.result.current.state).toEqual(state)
      expect(view.result.current.error).toMatch(/improvements changed/i)
      expect(view.result.current.error).toMatch(/review|reload/i)
      expect(view.result.current.error).toMatch(/try|retry/i)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("keeps a failed fix visible when a later queued fix succeeds", async () => {
    vi.useFakeTimers()
    const state = {
      identity: "notes",
      revision: 1,
      notes: [{ id: 1, revision: 1, status: "open" }],
      syncError: null,
      activeBatch: null,
    }
    let releaseFix: ((response: Response) => void) | undefined
    let fixes = 0
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path.endsWith("/fix") && ++fixes === 1)
          return new Promise<Response>((resolve) => {
            releaseFix = resolve
          })
        return Promise.resolve(Response.json(state))
      }),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let failed: Promise<boolean> | undefined
      let succeeded: Promise<boolean> | undefined
      act(() => {
        failed = view.result.current.change("fix")
        succeeded = view.result.current.change("fix")
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0)
        if (!releaseFix) throw new Error("Expected pending fix.")
        releaseFix(Response.json({ error: "First fix failed." }, { status: 409 }))
        expect(await failed).toBe(false)
        expect(await succeeded).toBe(true)
      })
      expect(fixes).toBe(2)
      expect(view.result.current.error).toBe("First fix failed.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("does not expand a queued Fix all snapshot when sync discovers new open work", async () => {
    vi.useFakeTimers()
    const state = { identity: "notes", revision: 1, notes: [], syncError: null, activeBatch: null }
    let releaseSync: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string) =>
      path.endsWith("/sync")
        ? new Promise<Response>((resolve) => {
            releaseSync = resolve
          })
        : Promise.resolve(Response.json(state)),
    )
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let changed: Promise<boolean> | undefined
      act(() => {
        changed = view.result.current.change("fix")
      })
      await act(async () => {
        if (!releaseSync) throw new Error("Expected pending background sync.")
        releaseSync(
          Response.json({
            ...state,
            revision: 2,
            notes: [
              {
                id: 1,
                localId: "original",
                revision: 1,
                kind: "improvement_note",
                author: "local",
                body: "Newly synchronized work",
                route: "/",
                target: "Save",
                selector: "#save",
                rect: { x: 1, y: 1, width: 10, height: 10 },
                thread: { originalStatus: "open", messages: [] },
                status: "open",
                sync: "synced",
              },
            ],
          }),
        )
        expect(await changed).toBe(false)
      })
      expect(fetch.mock.calls.some(([path]) => path.endsWith("/fix"))).toBe(false)
      expect(view.result.current.error).toMatch(/improvements changed/i)
      expect(view.result.current.busy).toBe(false)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("keeps Fix selected scoped when sync discovers other open work", async () => {
    vi.useFakeTimers()
    const selected = {
      id: 1,
      localId: "selected",
      revision: 1,
      kind: "improvement_note",
      author: "local",
      body: "Selected work",
      route: "/",
      target: "Save",
      selector: "#save",
      rect: { x: 1, y: 1, width: 10, height: 10 },
      thread: { originalStatus: "open", messages: [] },
      status: "open",
      sync: "synced",
    }
    const state = {
      identity: "notes",
      revision: 1,
      notes: [selected],
      syncError: null,
      activeBatch: null,
    }
    const unselected = { ...selected, id: 2, localId: "unselected", body: "Other work" }
    let releaseSync: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      if (path.endsWith("/sync"))
        return new Promise<Response>((resolve) => {
          releaseSync = resolve
        })
      if (path.endsWith("/fix")) return Promise.resolve(Response.json(state))
      return Promise.resolve(
        Response.json(
          options?.method === "POST"
            ? state
            : {
                ...state,
                revision: 2,
                notes: [selected, unselected],
              },
        ),
      )
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let changed: Promise<boolean> | undefined
      act(() => {
        changed = view.result.current.change("fix", {
          noteIds: [{ id: selected.id, revision: selected.revision }],
        })
      })
      await act(async () => {
        if (!releaseSync) throw new Error("Expected pending background sync.")
        releaseSync(Response.json({ ...state, revision: 2, notes: [selected, unselected] }))
        expect(await changed).toBe(true)
      })
      const request = fetch.mock.calls.find(([path]) => path.endsWith("/fix"))
      if (typeof request?.[1]?.body !== "string") throw new Error("Expected a serialized fix.")
      expect(JSON.parse(request[1].body)).toMatchObject({
        operation: "fix",
        noteIds: [{ id: selected.id, revision: selected.revision }],
      })
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each(["delete", "fix"])(
    "keeps background sync invisible and queues foreground %s with the refreshed revision",
    async (operation) => {
      vi.useFakeTimers()
      const state = {
        identity: "notes",
        revision: 1,
        notes: [{ id: 1, revision: 1, status: "open" }],
        syncError: null,
        activeBatch: null,
      }
      let syncs = 0
      let releaseSync: ((response: Response) => void) | undefined
      let releaseChange: ((response: Response) => void) | undefined
      const fetch = vi.fn((path: string, options?: RequestInit) => {
        if (path.endsWith("/sync") && ++syncs === 2)
          return new Promise<Response>((resolve) => {
            releaseSync = resolve
          })
        if (options?.method === "POST" && !path.endsWith("/sync"))
          return new Promise<Response>((resolve) => {
            releaseChange = resolve
          })
        return Promise.resolve(Response.json(state))
      })
      vi.stubGlobal("fetch", fetch)
      const busyStates: boolean[] = []
      const view = renderHook(() => {
        const value = useSavedNotes("local")
        busyStates.push(value.busy)
        return value
      })
      try {
        await act(() => vi.advanceTimersByTimeAsync(0))
        await act(() => vi.advanceTimersByTimeAsync(18_000))
        expect(syncs).toBe(2)
        expect(releaseSync).toBeDefined()
        expect(busyStates).not.toContain(true)
        let changed: Promise<boolean> | undefined
        act(() => {
          changed = view.result.current.change(
            operation,
            operation === "fix"
              ? { noteIds: [{ id: 1, revision: 1 }] }
              : { id: 1, expectedNoteRevision: 1 },
          )
        })
        expect(view.result.current.busy).toBe(true)
        let queuedChange: Promise<boolean> | undefined
        act(() => {
          queuedChange = view.result.current.change(
            operation,
            operation === "fix"
              ? { noteIds: [{ id: 1, revision: 1 }] }
              : { id: 1, expectedNoteRevision: 1 },
          )
        })
        expect(releaseChange).toBeUndefined()
        await act(async () => {
          if (!releaseSync) throw new Error("Expected pending background sync.")
          releaseSync(Response.json({ ...state, revision: 2 }))
          await vi.advanceTimersByTimeAsync(0)
        })
        const writes = fetch.mock.calls.filter(
          ([path, options]) => options?.method === "POST" && !path.endsWith("/sync"),
        )
        expect(writes).toHaveLength(1)
        const body = writes[0]?.[1]?.body
        if (typeof body !== "string") throw new Error("Expected a serialized mutation.")
        expect(JSON.parse(body)).toMatchObject(
          operation === "fix"
            ? { identity: "notes", revision: 2, noteIds: [{ id: 1, revision: 1 }] }
            : { identity: "notes", revision: 2, expectedNoteRevision: 1 },
        )
        expect(view.result.current.busy).toBe(true)
        await act(async () => {
          if (!releaseChange) throw new Error("Expected pending foreground change.")
          releaseChange(Response.json({ ...state, revision: 3 }))
          expect(await changed).toBe(true)
          await vi.advanceTimersByTimeAsync(0)
        })
        if (operation === "fix") {
          expect(await queuedChange).toBe(false)
          expect(
            fetch.mock.calls.filter(
              ([path, options]) => options?.method === "POST" && !path.endsWith("/sync"),
            ),
          ).toHaveLength(1)
          expect(view.result.current.busy).toBe(false)
          return
        }
        expect(view.result.current.busy).toBe(true)
        await act(async () => {
          releaseChange?.(Response.json({ ...state, revision: 4 }))
          expect(await queuedChange).toBe(true)
        })
        expect(view.result.current.busy).toBe(false)
        expect(view.result.current.state?.revision).toBe(4)
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    },
  )

  it("rejects a queued action if background sync changes branch or author identity", async () => {
    vi.useFakeTimers()
    const state = { identity: "first", revision: 1, notes: [], syncError: null, activeBatch: null }
    let releaseSync: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string) =>
      path.endsWith("/sync")
        ? new Promise<Response>((resolve) => {
            releaseSync = resolve
          })
        : Promise.resolve(Response.json(state)),
    )
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      let changed: Promise<boolean> | undefined
      act(() => {
        changed = view.result.current.change("fix")
      })
      await act(async () => {
        if (!releaseSync) throw new Error("Expected pending background sync.")
        releaseSync(Response.json({ ...state, identity: "second", revision: 2 }))
        expect(await changed).toBe(false)
      })
      expect(fetch.mock.calls.some(([path]) => path.endsWith("/fix"))).toBe(false)
      expect(view.result.current.error).toMatch(/branch changed/i)
      expect(view.result.current.busy).toBe(false)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("keeps a failed save visible through successful polling until an explicit retry", async () => {
    vi.useFakeTimers()
    let rejectSave = true
    const state = {
      identity: "notes",
      revision: 1,
      notes: [],
      syncError: null,
      activeBatch: null,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string, options?: RequestInit) =>
        Promise.resolve(
          path === "/api/improvement-notes" && options?.method === "POST" && rejectSave
            ? Response.json({ error: "The note could not be saved." }, { status: 409 })
            : Response.json(state),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.state).toEqual(state)
      await act(async () => {
        expect(await view.result.current.change("edit", { id: 1, body: "Updated" })).toBe(false)
      })
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.error).toBe("The note could not be saved.")
      rejectSave = false
      await act(async () => {
        expect(await view.result.current.change("edit", { id: 1, body: "Updated" })).toBe(true)
      })
      expect(view.result.current.error).toBe("")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reports a background read failure after two consecutive failures and clears it on recovery", async () => {
    vi.useFakeTimers()
    const state = {
      identity: "notes",
      revision: 1,
      notes: [],
      syncError: null,
      activeBatch: null,
    }
    let failedReads = 0
    const fetch = vi.fn((path: string, options?: RequestInit) => {
      if (path === "/api/improvement-notes/sync") return Promise.resolve(Response.json(state))
      if (path === "/api/improvement-notes" && options?.method !== "POST" && failedReads > 0) {
        failedReads--
        return Promise.reject(new Error("Offline"))
      }
      return Promise.resolve(Response.json(state))
    })
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      failedReads = 2
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.error).toBe("")

      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.error).toMatch(/load your notes.*extension/i)

      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.error).toBe("")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each([
    { failure: "access denial", status: 403 },
    { failure: "transient failure", status: 503 },
  ])(
    "ignores a delayed $failure from a read started before a successful edit",
    async ({ status }) => {
      vi.useFakeTimers()
      const note = {
        id: 1,
        localId: "original",
        revision: 1,
        kind: "improvement_note",
        author: "local",
        body: "Polish the save button",
        route: "/",
        target: "Save",
        selector: "#save",
        rect: { x: 1, y: 1, width: 10, height: 10 },
        thread: { originalStatus: "open", messages: [] },
        status: "open",
        sync: "local",
      }
      const initial = {
        identity: "notes",
        revision: 1,
        notes: [note],
        syncError: null,
        activeBatch: null,
      }
      const edit = { id: note.id, body: "Clarify the save button label", expectedNoteRevision: 1 }
      const edited = {
        ...initial,
        revision: 2,
        notes: [{ ...note, body: edit.body, revision: 2 }],
      }
      let saved = initial
      let reads = 0
      let releaseRead: ((response: Response) => void) | undefined
      vi.stubGlobal(
        "fetch",
        vi.fn((path: string, options?: RequestInit) => {
          if (path === "/api/improvement-notes/sync") return Promise.resolve(Response.json(saved))
          if (path !== "/api/improvement-notes") throw new Error(`Unexpected request: ${path}`)
          if (options?.method === "POST") {
            saved = edited
            return Promise.resolve(Response.json(saved))
          }
          if (++reads === 2)
            return new Promise<Response>((resolve) => {
              releaseRead = resolve
            })
          if (reads === 3) return Promise.resolve(Response.json({}, { status: 503 }))
          return Promise.resolve(Response.json(saved))
        }),
      )
      const view = renderHook(() => useSavedNotes("local"))
      try {
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(view.result.current.state).toEqual(initial)

        await act(() => vi.advanceTimersByTimeAsync(3000))
        const completeRead = releaseRead
        if (!completeRead) throw new Error("Expected a pending notes read.")
        await act(async () => {
          expect(await view.result.current.change("edit", edit)).toBe(true)
        })
        expect(view.result.current.state).toEqual(edited)

        await act(async () => {
          completeRead(Response.json({}, { status }))
          await vi.advanceTimersByTimeAsync(0)
        })
        expect(view.result.current).toMatchObject({ state: edited, error: "" })

        await act(() => vi.advanceTimersByTimeAsync(3000))
        expect(reads).toBe(3)
        expect(view.result.current.error).toBe("")
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    },
  )

  it("reports the initial background notes load failure immediately", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        path === "/api/improvement-notes/sync"
          ? Promise.resolve(Response.json({}))
          : Promise.reject(new Error("Offline")),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.error).toMatch(/load your notes.*extension/i)
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reports a persisted sync failure on the initial load", async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json({
            identity: "notes",
            revision: 1,
            notes: [],
            syncError: "Hub sync failed: Offline.",
            syncErrorTransient: true,
            activeBatch: null,
          }),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.state?.syncError).toBe("Hub sync failed: Offline.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reports transient sync results only after two attempts, not repeated reads", async () => {
    vi.useFakeTimers()
    const state = {
      identity: "notes",
      revision: 1,
      notes: [],
      syncError: null as string | null,
      syncErrorTransient: false,
      activeBatch: null,
    }
    let offline = false
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        if (path.endsWith("/sync")) {
          state.syncError = offline ? "Hub sync failed: Offline." : null
          state.syncErrorTransient = offline
        }
        return Promise.resolve(Response.json(state))
      }),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      offline = true
      await act(() => vi.advanceTimersByTimeAsync(18_000))
      expect(view.result.current.state?.syncError).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.state?.syncError).toBeNull()
      await act(() => vi.advanceTimersByTimeAsync(15_000))
      expect(view.result.current.state?.syncError).toBe("Hub sync failed: Offline.")
      offline = false
      await act(() => vi.advanceTimersByTimeAsync(18_000))
      expect(view.result.current.state?.syncError).toBeNull()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("reports a persisted transient sync failure when the notes identity changes", async () => {
    vi.useFakeTimers()
    let identity = "branch-a"
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          Response.json({
            identity,
            revision: 1,
            notes: [],
            syncError: identity === "branch-b" ? "Hub sync failed: Offline." : null,
            syncErrorTransient: identity === "branch-b",
            activeBatch: null,
          }),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.state?.identity).toBe("branch-a")
      identity = "branch-b"
      await act(() => vi.advanceTimersByTimeAsync(3000))
      expect(view.result.current.state?.syncError).toBe("Hub sync failed: Offline.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it.each(["Access revoked.", "Copilot dispatch failed or its outcome is unknown."])(
    "reports a non-transient sync result immediately: %s",
    async (message) => {
      vi.useFakeTimers()
      let failed = false
      const state = { identity: "notes", revision: 1, notes: [], activeBatch: null }
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            Response.json({
              ...state,
              syncError: failed ? message : null,
              syncErrorTransient: false,
            }),
          ),
        ),
      )
      const view = renderHook(() => useSavedNotes("local"))
      try {
        await act(() => vi.advanceTimersByTimeAsync(0))
        failed = true
        await act(() => vi.advanceTimersByTimeAsync(18_000))
        expect(view.result.current.state?.syncError).toBe(message)
      } finally {
        view.unmount()
        vi.useRealTimers()
      }
    },
  )

  it("reports lost access during synchronization without retaining notes", async () => {
    vi.useFakeTimers()
    const state = { identity: "notes", revision: 1, notes: [], syncError: null, activeBatch: null }
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) =>
        Promise.resolve(
          path.endsWith("/sync")
            ? Response.json({ error: "Access revoked." }, { status: 403 })
            : Response.json(state),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.state).toBeNull()
      expect(view.result.current.error).toBe("Access revoked.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("confirms the branch only after background sync, so lost access is not undone", async () => {
    vi.useFakeTimers()
    const state = { identity: "notes", revision: 1, notes: [], syncError: null, activeBatch: null }
    let revoked = false
    let releaseSync: ((response: Response) => void) | undefined
    const fetch = vi.fn((path: string) =>
      path.endsWith("/sync")
        ? new Promise<Response>((resolve) => {
            releaseSync = resolve
          })
        : Promise.resolve(
            revoked
              ? Response.json({ error: "Access revoked." }, { status: 403 })
              : Response.json(state),
          ),
    )
    vi.stubGlobal("fetch", fetch)
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      const reads = fetch.mock.calls.length
      let confirmed: Promise<string | undefined> | undefined
      act(() => {
        confirmed = view.result.current.confirmIdentity()
      })
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(fetch.mock.calls.length).toBe(reads)

      revoked = true
      await act(async () => {
        if (!releaseSync) throw new Error("Expected pending background sync.")
        releaseSync(Response.json({ error: "Access revoked." }, { status: 403 }))
        expect(await confirmed).toBeUndefined()
      })
      expect(fetch.mock.calls.length).toBe(reads + 1)
      expect(view.result.current.state).toBeNull()
      expect(view.result.current.error).toBe("Access revoked.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it("clears notes when the branch confirmation loses access", async () => {
    vi.useFakeTimers()
    const state = { identity: "notes", revision: 1, notes: [], syncError: null, activeBatch: null }
    let revoked = false
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          revoked
            ? Response.json({ error: "Access revoked." }, { status: 403 })
            : Response.json(state),
        ),
      ),
    )
    const view = renderHook(() => useSavedNotes("local"))
    try {
      await act(() => vi.advanceTimersByTimeAsync(0))
      expect(view.result.current.state).toEqual(state)
      revoked = true
      await act(async () => {
        expect(await view.result.current.confirmIdentity()).toBeUndefined()
      })
      expect(view.result.current.state).toBeNull()
      expect(view.result.current.error).toBe("Access revoked.")
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })
})
