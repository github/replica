import { act, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { octocatRootComment } from "@/storybook/fixtures/review/comments"
import { copy } from "@utils/prototype-canvas/en"
import { importedPrototype, publicationHub } from "@utils/resolve-prototype-publication/fixtures"

import { renderPrototypeCanvasHubPanel } from "./test-support/render-prototype-canvas-hub-panel"

describe("PrototypeCanvasHubPanel() comment refresh", () => {
  it("refreshes comments every 30 seconds without connecting to the unsupported live endpoint", async () => {
    vi.useFakeTimers()
    const fetch = vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        input === "/api/hub/events"
          ? Response.json({ error: "Not implemented" }, { status: 501 })
          : Response.json({
              comments: [octocatRootComment],
              hasMore: false,
              nextCursor: null,
            }),
      ),
    )
    vi.stubGlobal("fetch", fetch)
    const view = renderPrototypeCanvasHubPanel({
      status: { ...publicationHub, state: "connected", prototype: importedPrototype },
    })
    function commentRequests() {
      return fetch.mock.calls.filter(([url]) => url === "/api/hub/comments")
    }
    function liveRequests() {
      return fetch.mock.calls.filter(([url]) => url === "/api/hub/events")
    }

    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(commentRequests()).toHaveLength(1)
    await act(() => vi.advanceTimersByTimeAsync(29_999))
    expect(commentRequests()).toHaveLength(1)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(commentRequests()).toHaveLength(2)
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(commentRequests()).toHaveLength(3)
    expect(liveRequests()).toHaveLength(0)
    expect(screen.queryByText(copy.commentLiveUpdatesPaused)).not.toBeInTheDocument()
    view.unmount()
  })
})
