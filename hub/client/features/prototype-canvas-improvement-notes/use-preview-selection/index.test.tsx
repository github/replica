import { act, fireEvent, render, renderHook, waitFor } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { octocatRootComment } from "@/storybook/fixtures/review/comments"

import { copy } from "../en"
import type { Note } from "../types"
import { usePreviewSelection } from "."

function isClearSelectionMessage(message: unknown): boolean {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === "replica:canvas:clear-selection"
  )
}

describe("usePreviewSelection()", () => {
  it("reports each outage once, keeps polling, and can report a new outage after recovery", async () => {
    const nonce = "00000000-0000-4000-8000-000000000001"
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const frameRef = createRef<HTMLIFrameElement>()
    const loaded = vi.fn()
    render(<iframe ref={frameRef} title="Preview" onLoad={loaded} />)
    await waitFor(() => expect(loaded).toHaveBeenCalled())
    vi.useFakeTimers()
    const source = frameRef.current!.contentWindow!
    const post = vi.spyOn(source, "postMessage")
    const onCancel = vi.fn()
    const onProblem = vi.fn()
    const onSelect = vi.fn()
    const onRoute = vi.fn()
    const { result, unmount } = renderHook(() =>
      usePreviewSelection({
        frameRef,
        previewUrl: "https://preview.example.test/",
        notes: [],
        annotating: true,
        composing: false,
        onSelect,
        onRoute,
        onCancel,
        onProblem,
        selectionShortcut: false,
        onToggle: vi.fn(),
      }),
    )

    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(onProblem).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(2_000))
    expect(result.current.ready).toBe(false)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onProblem).toHaveBeenCalledExactlyOnceWith(copy.bridgeUnavailable)
    post.mockClear()
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onProblem).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(
      { type: "replica:canvas:request-ready", nonce },
      "https://preview.example.test",
    )
    expect(post).toHaveBeenCalledWith(
      { type: "replica:canvas:resolve", nonce, anchors: [] },
      "https://preview.example.test",
    )

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          origin: "https://preview.example.test",
          data: {
            type: "replica:canvas:ready",
            nonce,
            protocolVersion: 1,
            improvementSelection: true,
            route: { pathname: "/", search: "", hash: "" },
          },
        }),
      )
    })
    expect(result.current.ready).toBe(true)
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(onProblem).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(8_000))
    expect(result.current.ready).toBe(false)
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(onProblem).toHaveBeenCalledTimes(2)
    unmount()
  })

  it("reports an incompatible bridge once across note changes until it recovers", async () => {
    const nonce = "00000000-0000-4000-8000-000000000003"
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const frameRef = createRef<HTMLIFrameElement>()
    const loaded = vi.fn()
    render(<iframe ref={frameRef} title="Preview" onLoad={loaded} />)
    await waitFor(() => expect(loaded).toHaveBeenCalled())
    vi.useFakeTimers()
    const source = frameRef.current!.contentWindow!
    const onSelect = vi.fn()
    const onRoute = vi.fn()
    const onCancel = vi.fn()
    const onProblem = vi.fn()
    const note: Note = {
      id: 1,
      localId: "note",
      kind: "improvement_note",
      author: "local",
      body: "Improve this",
      route: "/",
      target: "Target",
      selector: null,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      anchor: octocatRootComment.anchor,
      status: "open",
      sync: "local",
      revision: 1,
      thread: { originalStatus: "open", messages: [] },
    }
    const view = renderHook(
      ({ notes }: { notes: Note[] }) =>
        usePreviewSelection({
          frameRef,
          previewUrl: "https://preview.example.test/",
          notes,
          annotating: true,
          composing: false,
          onSelect,
          onRoute,
          onCancel,
          onProblem,
          selectionShortcut: false,
          onToggle: vi.fn(),
        }),
      { initialProps: { notes: [] as Note[] } },
    )
    function receive(data: Record<string, unknown>) {
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            source,
            origin: "https://preview.example.test",
            data: { nonce, ...data },
          }),
        )
      })
    }

    for (let poll = 0; poll < 5; poll++) {
      receive({
        type: "replica:canvas:ready",
        protocolVersion: 0,
        route: { pathname: "/", search: "", hash: "" },
      })
      receive({ type: "replica:canvas:resolved", results: [] })
      await act(() => vi.advanceTimersByTimeAsync(2_000))
    }
    expect(view.result.current.ready).toBe(false)
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onProblem).toHaveBeenCalledExactlyOnceWith(copy.bridgeUnavailable)

    view.rerender({ notes: [note] })
    receive({
      type: "replica:canvas:ready",
      protocolVersion: 0,
      route: { pathname: "/", search: "", hash: "" },
    })
    view.rerender({ notes: [] })
    receive({
      type: "replica:canvas:ready",
      protocolVersion: 0,
      route: { pathname: "/", search: "", hash: "" },
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onProblem).toHaveBeenCalledTimes(1)

    receive({
      type: "replica:canvas:ready",
      protocolVersion: 1,
      improvementSelection: true,
      route: { pathname: "/", search: "", hash: "" },
    })
    expect(view.result.current.ready).toBe(true)
    receive({
      type: "replica:canvas:ready",
      protocolVersion: 0,
      route: { pathname: "/", search: "", hash: "" },
    })
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(onProblem).toHaveBeenCalledTimes(2)

    fireEvent.load(frameRef.current!)
    const cancellationsAfterReload = onCancel.mock.calls.length
    receive({
      type: "replica:canvas:ready",
      protocolVersion: 0,
      route: { pathname: "/", search: "", hash: "" },
    })
    view.rerender({ notes: [note] })
    receive({
      type: "replica:canvas:ready",
      protocolVersion: 0,
      route: { pathname: "/", search: "", hash: "" },
    })
    expect(onCancel).toHaveBeenCalledTimes(cancellationsAfterReload + 1)
    expect(onProblem).toHaveBeenCalledTimes(3)
    view.unmount()
  })

  it.each([
    { type: "replica:canvas:selected", anchor: octocatRootComment.anchor },
    { type: "replica:canvas:resolved", results: [{ id: 1, x: 10, y: 20 }] },
  ])(
    "uses valid $type messages as heartbeats but ignores unknown or untrusted traffic",
    async (message) => {
      const nonce = "00000000-0000-4000-8000-000000000002"
      vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
      const frameRef = createRef<HTMLIFrameElement>()
      const loaded = vi.fn()
      render(<iframe ref={frameRef} title="Preview" onLoad={loaded} />)
      await waitFor(() => expect(loaded).toHaveBeenCalled())
      vi.useFakeTimers()
      const source = frameRef.current!.contentWindow!
      const onCancel = vi.fn()
      const onProblem = vi.fn()
      const onRoute = vi.fn()
      const onSelect = vi.fn()
      const view = renderHook(() =>
        usePreviewSelection({
          frameRef,
          previewUrl: "https://preview.example.test/",
          notes: [],
          annotating: true,
          composing: false,
          onSelect,
          onRoute,
          onCancel,
          onProblem,
          selectionShortcut: false,
          onToggle: vi.fn(),
        }),
      )
      function receive(
        data: Record<string, unknown>,
        origin = "https://preview.example.test",
        sender: MessageEventSource = source,
      ) {
        act(() => {
          window.dispatchEvent(
            new MessageEvent("message", { source: sender, origin, data: { nonce, ...data } }),
          )
        })
      }
      receive({
        type: "replica:canvas:ready",
        protocolVersion: 1,
        improvementSelection: true,
        route: { pathname: "/", search: "", hash: "" },
      })
      await act(() => vi.advanceTimersByTimeAsync(18_000))
      receive(message)
      await act(() => vi.advanceTimersByTimeAsync(18_000))
      expect(view.result.current.ready).toBe(true)
      expect(onProblem).not.toHaveBeenCalled()

      receive({ type: "replica:canvas:unknown" })
      receive({ type: "replica:canvas:resolved", results: [{ id: 1, x: "invalid", y: 20 }] })
      receive(message, "https://untrusted.example.test")
      receive(message, "https://preview.example.test", window)
      receive({ ...message, nonce: "stale" })
      await act(() => vi.advanceTimersByTimeAsync(4_000))
      expect(view.result.current.ready).toBe(false)
      expect(onCancel).toHaveBeenCalledTimes(1)
      expect(onProblem).toHaveBeenCalledExactlyOnceWith(copy.bridgeUnavailable)
      view.unmount()
    },
  )

  it("keeps the active selection overlay through note refresh and clears it when composition closes", async () => {
    const nonce = "00000000-0000-4000-8000-000000000004"
    vi.spyOn(crypto, "randomUUID").mockReturnValue(nonce)
    const frameRef = createRef<HTMLIFrameElement>()
    const loaded = vi.fn()
    render(<iframe ref={frameRef} title="Preview" onLoad={loaded} />)
    await waitFor(() => expect(loaded).toHaveBeenCalled())

    const source = frameRef.current!.contentWindow!
    const post = vi.spyOn(source, "postMessage")
    const onCancel = vi.fn()
    const onProblem = vi.fn()
    const onRoute = vi.fn()
    const onSelect = vi.fn()
    const onToggle = vi.fn()
    const note: Note = {
      id: 1,
      localId: "note",
      kind: "improvement_note",
      author: "local",
      body: "Improve this",
      route: "/",
      target: "Target",
      selector: null,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      anchor: octocatRootComment.anchor,
      status: "open",
      sync: "local",
      revision: 1,
      thread: { originalStatus: "open", messages: [] },
    }
    const view = renderHook(
      ({ notes, composing }: { notes: Note[]; composing: boolean }) =>
        usePreviewSelection({
          frameRef,
          previewUrl: "https://preview.example.test/",
          notes,
          annotating: false,
          composing,
          onSelect,
          onRoute,
          onCancel,
          onProblem,
          selectionShortcut: false,
          onToggle,
        }),
      { initialProps: { notes: [] as Note[], composing: true } },
    )

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          origin: "https://preview.example.test",
          data: {
            type: "replica:canvas:ready",
            nonce,
            protocolVersion: 1,
            improvementSelection: true,
            route: { pathname: "/", search: "", hash: "" },
          },
        }),
      )
    })
    expect(view.result.current.ready).toBe(true)

    post.mockClear()
    view.rerender({ notes: [note], composing: true })
    expect(view.result.current.ready).toBe(true)
    expect(post.mock.calls.some(([message]) => isClearSelectionMessage(message))).toBe(false)
    expect(post).toHaveBeenCalledWith(
      {
        type: "replica:canvas:resolve",
        nonce,
        anchors: [{ id: note.id, anchor: note.anchor }],
      },
      "https://preview.example.test",
    )

    post.mockClear()
    view.rerender({ notes: [note], composing: false })
    expect(post).toHaveBeenCalledWith(
      { type: "replica:canvas:clear-selection", nonce },
      "https://preview.example.test",
    )
    view.unmount()
  })
})
