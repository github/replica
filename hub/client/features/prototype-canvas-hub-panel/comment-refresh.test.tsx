import { act, fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { octocatRootComment } from "@/storybook/fixtures/review/comments"
import { copy } from "@utils/prototype-canvas/en"
import { reviewCommentsCopy } from "@utils/review-comment/en"
import { importedPrototype, publicationHub } from "@utils/resolve-prototype-publication/fixtures"

import { createReviewEventStream } from "./test-support/create-review-event-stream"
import { renderPrototypeCanvasHubPanel } from "./test-support/render-prototype-canvas-hub-panel"

describe("PrototypeCanvasHubPanel() comment refresh", () => {
  it("polls during setup and outages, but refreshes from live events after each subscription", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let body = "Initial comment"
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      return Promise.resolve(
        Response.json({
          comments:
            input === "/api/hub/comments?local_only=true" ? [] : [{ ...octocatRootComment, body }],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    function commentRequests() {
      return fetchMock.mock.calls.filter(([url]) => url === "/api/hub/comments")
    }

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(commentRequests()).toHaveLength(1)
    const streamRequest = fetchMock.mock.calls.find(
      ([input]) => typeof input === "string" && input.startsWith("/api/hub/events"),
    )
    expect(streamRequest).toBeDefined()
    expect(new Headers(streamRequest?.[1]?.headers).get("X-Replica-Canvas-Token")).toBe("local")
    expect(streamRequest?.[1]?.signal).toBeInstanceOf(AbortSignal)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(commentRequests()).toHaveLength(2)
    await act(() => stream.write('{"type":"rea'))
    expect(commentRequests()).toHaveLength(2)
    await act(() => stream.write('dy"}\n'))
    expect(commentRequests()).toHaveLength(3)
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    body = "Saved remotely"
    await act(() => stream.send("changed"))
    expect(screen.getByRole("button", { name: /Saved remotely/ })).toBeVisible()
    expect(commentRequests()).toHaveLength(4)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(commentRequests()).toHaveLength(4)
    await act(() => stream.send("unavailable"))
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(commentRequests()).toHaveLength(5)
    body = "Saved while disconnected"
    await act(() => stream.send("ready"))
    expect(commentRequests()).toHaveLength(6)
    expect(screen.getByRole("button", { name: /Saved while disconnected/ })).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(commentRequests()).toHaveLength(6)
    expect(screen.queryByText(copy.commentLiveUpdatesPaused)).not.toBeInTheDocument()
    view.unmount()
  })

  it("discovers another panel's local notes without replacing live remote comments", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    const localComment = {
      ...octocatRootComment,
      id: 8_000_000_000_001,
      body: "A private local note",
      buildNumber: null,
      buildPath: null,
      draftRevisionId: 7,
    }
    let localSaved = false
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      const localOnly = typeof input === "string" && input.includes("local_only=true")
      return Promise.resolve(
        Response.json({
          comments: localOnly
            ? localSaved
              ? [localComment]
              : []
            : // Hub omits the revision ID on published roots.
              [octocatRootComment],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => stream.send("ready"))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    localSaved = true
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/hub/comments")).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledWith("/api/hub/comments?local_only=true", expect.anything())
    expect(screen.getByRole("button", { name: /Please align this control/ })).toBeVisible()
    expect(screen.getByRole("button", { name: /A private local note/ })).toBeVisible()
    localSaved = false
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(screen.queryByRole("button", { name: /A private local note/ })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Please align this control/ })).toBeVisible()
    view.unmount()
  })

  it("coalesces changes received during a read into one trailing refresh", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let finishRead: ((response: Response) => void) | undefined
    let reads = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      reads += 1
      if (reads === 2)
        return new Promise<Response>((resolve) => {
          finishRead = resolve
        })
      return Promise.resolve(
        Response.json({
          comments: [{ ...octocatRootComment, body: reads === 1 ? "Original" : "Latest saved" }],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    await act(() => stream.send("ready"))
    expect(reads).toBe(2)
    await act(async () => {
      await stream.send("changed")
      await stream.send("changed")
      await stream.send("changed")
    })
    expect(reads).toBe(2)
    await act(async () => {
      finishRead?.(
        Response.json({
          comments: [{ ...octocatRootComment, body: "Intermediate saved" }],
          hasMore: false,
          nextCursor: null,
        }),
      )
      await Promise.resolve()
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(reads).toBe(3)
    expect(screen.getByRole("button", { name: /Latest saved/ })).toBeVisible()
    expect(screen.queryByRole("button", { name: /Intermediate saved/ })).not.toBeInTheDocument()
    view.unmount()
  })

  it("defers changes during a mutation and refreshes once after the save", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    const initial = {
      ...octocatRootComment,
      viewerLastSeenActivityVersion: octocatRootComment.activityVersion,
    }
    let finishSave: ((response: Response) => void) | undefined
    let saved = false
    let reads = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input, options) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      if (input === "/api/hub/comments/1/replies" && options?.method === "POST")
        return new Promise<Response>((resolve) => {
          finishSave = resolve
        })
      if (input === "/api/hub/comments") reads += 1
      return Promise.resolve(
        Response.json({
          comments: [{ ...initial, body: saved ? "Latest after save" : initial.body }],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => stream.send("ready"))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    fireEvent.click(screen.getByRole("button", { name: /Please align this control/ }))
    const dialog = screen.getByRole("dialog", { name: reviewCommentsCopy.threadHeading })
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reply" }), {
      target: { value: "A saved reply" },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Reply" }))
    await act(async () => {
      await stream.send("changed")
      await stream.send("changed")
    })
    expect(reads).toBe(2)
    await act(async () => {
      saved = true
      finishSave?.(Response.json({}))
      await Promise.resolve()
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(reads).toBe(3)
    expect(dialog).toHaveTextContent("Latest after save")
    expect(within(dialog).getByRole("textbox", { name: "Reply" })).toHaveValue("")
    view.unmount()
  })

  it("clears denied comments, ignores an older success, and stops retries for the same scope", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let finishRead: ((response: Response) => void) | undefined
    let reads = 0
    const initial = {
      ...octocatRootComment,
      viewerLastSeenActivityVersion: octocatRootComment.activityVersion,
    }
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      reads += 1
      if (reads === 2)
        return new Promise<Response>((resolve) => {
          finishRead = resolve
        })
      return Promise.resolve(
        Response.json({ comments: [initial], hasMore: false, nextCursor: null }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    await act(() => stream.send("ready"))
    expect(reads).toBe(2)
    await act(() => stream.send("denied"))
    expect(screen.queryByText(initial.body!)).not.toBeInTheDocument()
    await act(async () => {
      finishRead?.(Response.json({ comments: [initial], hasMore: false, nextCursor: null }))
      await Promise.resolve()
    })
    view.rerender({ status: { ...status } })
    fireEvent.focus(window)
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(screen.queryByText(initial.body!)).not.toBeInTheDocument()
    expect(reads).toBe(2)
    expect(
      fetchMock.mock.calls.filter(
        ([url]) => typeof url === "string" && url.startsWith("/api/hub/events"),
      ),
    ).toHaveLength(1)
    view.unmount()
  })

  it("keeps denied reviews stopped across a temporary status outage", async () => {
    vi.useFakeTimers()
    const streams: ReturnType<typeof createReviewEventStream>[] = []
    let reads = 0
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        if (typeof input === "string" && input.startsWith("/api/hub/events")) {
          const stream = createReviewEventStream()
          streams.push(stream)
          return Promise.resolve(stream.response)
        }
        reads += 1
        return Promise.resolve(
          Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null }),
        )
      }),
    )
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => streams[0]!.send("denied"))
    view.rerender({
      status: {
        state: "unavailable",
        repository: status.repository,
        branch: status.branch,
        hubOrigin: status.hubOrigin,
        message: "Temporary outage",
      },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    view.rerender({ status })
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(reads).toBe(1)
    expect(streams).toHaveLength(1)
    view.unmount()
  })

  it("retries the full comment read on the next tick after a live refresh fails", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let remoteFails = false
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      if (input === "/api/hub/comments" && remoteFails)
        return Promise.resolve(Response.json({ error: "Hub is busy" }, { status: 503 }))
      return Promise.resolve(
        Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    function fullReads() {
      return fetchMock.mock.calls.filter(([url]) => url === "/api/hub/comments").length
    }
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => stream.send("ready"))
    remoteFails = true
    await act(() => stream.send("changed"))
    const afterFailure = fullReads()
    remoteFails = false
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(fullReads()).toBe(afterFailure + 1)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(fullReads()).toBe(afterFailure + 1)
    view.unmount()
  })

  it("reloads the full comment collection on focus while live updates are healthy", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let unread = false
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      return Promise.resolve(
        Response.json({
          comments: [
            {
              ...octocatRootComment,
              viewerLastSeenActivityVersion: unread ? null : octocatRootComment.activityVersion,
            },
          ],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => stream.send("ready"))
    const before = fetchMock.mock.calls.filter(([url]) => url === "/api/hub/comments").length
    unread = true
    await act(async () => {
      fireEvent.focus(window)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/hub/comments")).toHaveLength(
      before + 1,
    )
    view.unmount()
  })

  it("keeps a scope stopped after Hub status reports denied and then recovers", async () => {
    vi.useFakeTimers()
    const streams: ReturnType<typeof createReviewEventStream>[] = []
    let reads = 0
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        if (typeof input === "string" && input.startsWith("/api/hub/events")) {
          const stream = createReviewEventStream()
          streams.push(stream)
          return Promise.resolve(stream.response)
        }
        reads += 1
        return Promise.resolve(
          Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null }),
        )
      }),
    )
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => streams[0]!.send("ready"))
    const readsBeforeDenial = reads
    view.rerender({
      status: {
        state: "denied",
        repository: status.repository,
        branch: status.branch,
        hubOrigin: status.hubOrigin,
        message: "Access removed",
      },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    view.rerender({ status })
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(reads).toBe(readsBeforeDenial)
    expect(streams).toHaveLength(1)
    view.unmount()
  })

  it("ignores an earlier visit's mutation denial after switching away and back", async () => {
    vi.useFakeTimers()
    let finishSave: ((response: Response) => void) | undefined
    const initial = {
      ...octocatRootComment,
      viewerLastSeenActivityVersion: octocatRootComment.activityVersion,
    }
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input, options) => {
        if (typeof input === "string" && input.startsWith("/api/hub/events"))
          return Promise.resolve(createReviewEventStream().response)
        if (input === "/api/hub/comments/1/replies" && options?.method === "POST")
          return new Promise<Response>((resolve) => {
            finishSave = resolve
          })
        return Promise.resolve(
          Response.json({ comments: [initial], hasMore: false, nextCursor: null }),
        )
      }),
    )
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    fireEvent.click(screen.getByRole("button", { name: /Please align this control/ }))
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), {
      target: { value: "A pending reply" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reply" }))
    expect(finishSave).toBeTypeOf("function")
    view.rerender({ status: { ...status, reviewConnectionId: "another-connection" } })
    await act(() => vi.advanceTimersByTimeAsync(0))
    view.rerender({ status })
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    expect(screen.getByRole("button", { name: /Please align this control/ })).toBeVisible()
    await act(async () => {
      finishSave!(Response.json({ error: "Old request denied" }, { status: 403 }))
      await Promise.resolve()
    })
    expect(screen.getByRole("button", { name: /Please align this control/ })).toBeVisible()
    view.unmount()
  })

  it("allows a previously denied scope after switching away and back", async () => {
    vi.useFakeTimers()
    const streams: ReturnType<typeof createReviewEventStream>[] = []
    let reads = 0
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        if (typeof input === "string" && input.startsWith("/api/hub/events")) {
          const stream = createReviewEventStream()
          streams.push(stream)
          return Promise.resolve(stream.response)
        }
        reads += 1
        return Promise.resolve(
          Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null }),
        )
      }),
    )
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => streams[0]!.send("denied"))
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(reads).toBe(1)
    view.rerender({
      status: {
        ...status,
        reviewRevision: { ...status.reviewRevision!, connectionId: "replacement-connection" },
      },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(reads).toBe(2)
    view.rerender({ status })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(reads).toBe(3)
    expect(streams).toHaveLength(3)
    view.unmount()
  })

  it("clears a denied mutation's protected comments without retrying the write or discarding its reply draft", async () => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    const replacementStream = createReviewEventStream()
    const initial = {
      ...octocatRootComment,
      viewerLastSeenActivityVersion: octocatRootComment.activityVersion,
    }
    let finishSave: ((response: Response) => void) | undefined
    let reads = 0
    let streams = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input, options) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(++streams === 1 ? stream.response : replacementStream.response)
      if (input === "/api/hub/comments/1/replies" && options?.method === "POST")
        return new Promise<Response>((resolve) => {
          finishSave = resolve
        })
      if (input === "/api/hub/comments") reads += 1
      return Promise.resolve(
        Response.json({ comments: [initial], hasMore: false, nextCursor: null }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const status = {
      ...publicationHub,
      state: "connected" as const,
      prototype: importedPrototype,
    }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => stream.send("ready"))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    fireEvent.click(screen.getByRole("button", { name: /Please align this control/ }))
    fireEvent.change(screen.getByRole("textbox", { name: "Reply" }), {
      target: { value: "Keep this unsent reply" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reply" }))
    await act(async () => {
      finishSave?.(Response.json({ error: "Access removed" }, { status: 403 }))
      await Promise.resolve()
    })
    expect(screen.queryByText(initial.body!)).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(reads).toBe(2)
    expect(
      fetchMock.mock.calls.filter(
        ([input, options]) => input === "/api/hub/comments/1/replies" && options?.method === "POST",
      ),
    ).toHaveLength(1)
    view.rerender({
      status: {
        ...status,
        reviewRevision: { ...status.reviewRevision!, connectionId: "replacement-connection" },
      },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    const toggle = screen.getByRole("button", { name: /^Comments, 1/ })
    if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle)
    fireEvent.click(screen.getByRole("button", { name: /Please align this control/ }))
    expect(screen.getByRole("textbox", { name: "Reply" })).toHaveValue("Keep this unsent reply")
    view.unmount()
  })

  it.each([401, 403])("stops refreshes after a current comment read returns %s", async (status) => {
    vi.useFakeTimers()
    const stream = createReviewEventStream()
    let reads = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(stream.response)
      reads += 1
      return Promise.resolve(
        reads === 1
          ? Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null })
          : Response.json({ error: "Access removed" }, { status }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
      open: false,
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    await act(() => stream.send("ready"))
    expect(
      screen.queryByRole("button", { name: /Please align this control/ }),
    ).not.toBeInTheDocument()
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(reads).toBe(2)
    view.unmount()
  })

  it("ignores an old scope's late denial after loading the new connection", async () => {
    vi.useFakeTimers()
    const first = createReviewEventStream()
    const second = createReviewEventStream()
    let finishOldRead: ((response: Response) => void) | undefined
    let streams = 0
    let reads = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events"))
        return Promise.resolve(++streams === 1 ? first.response : second.response)
      reads += 1
      if (reads === 2)
        return new Promise<Response>((resolve) => {
          finishOldRead = resolve
        })
      return Promise.resolve(
        Response.json({
          comments: [{ ...octocatRootComment, body: reads === 1 ? "Old scope" : "New scope" }],
          hasMore: false,
          nextCursor: null,
        }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => first.send("ready"))
    view.rerender({
      status: {
        ...status,
        reviewRevision: { ...status.reviewRevision!, connectionId: "replacement-connection" },
      },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(streams).toBe(2)
    await act(() => second.send("ready"))
    await act(async () => {
      finishOldRead?.(Response.json({ error: "Previous access removed" }, { status: 403 }))
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole("button", { name: /^Comments, 1/ }))
    expect(screen.getByRole("button", { name: /New scope/ })).toBeVisible()
    const before = reads
    await act(() => second.send("changed"))
    expect(reads).toBe(before + 1)
    expect(screen.getByRole("button", { name: /New scope/ })).toBeVisible()
    view.unmount()
  })

  it("falls back when the local stream closes and aborts replacement streams on disconnect and unmount", async () => {
    vi.useFakeTimers()
    const first = createReviewEventStream()
    const second = createReviewEventStream()
    const third = createReviewEventStream()
    const streams = [first, second, third]
    const signals: AbortSignal[] = []
    let reads = 0
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input, options) => {
      if (typeof input === "string" && input.startsWith("/api/hub/events")) {
        signals.push(options!.signal!)
        return Promise.resolve(streams[signals.length - 1]!.response)
      }
      if (input === "/api/hub/comments") reads += 1
      return Promise.resolve(
        Response.json({ comments: [octocatRootComment], hasMore: false, nextCursor: null }),
      )
    })
    vi.stubGlobal("fetch", fetchMock)
    const status = { ...publicationHub, state: "connected" as const, prototype: importedPrototype }
    const view = renderPrototypeCanvasHubPanel({ status, open: false })
    await act(() => vi.advanceTimersByTimeAsync(0))
    await act(() => first.send("ready"))
    expect(reads).toBe(2)
    await act(() => first.close())
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(signals).toHaveLength(2)
    expect(reads).toBe(3)
    await act(() => second.send("ready"))
    expect(reads).toBe(4)
    view.rerender({ status: { ...status, state: "disconnected", prototype: undefined } })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(signals[1]!.aborted).toBe(true)
    const stoppedAt = fetchMock.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(fetchMock).toHaveBeenCalledTimes(stoppedAt)
    view.rerender({ status })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(signals).toHaveLength(3)
    view.unmount()
    expect(signals[2]!.aborted).toBe(true)
    const unmountedAt = fetchMock.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(fetchMock).toHaveBeenCalledTimes(unmountedAt)
  })
})
