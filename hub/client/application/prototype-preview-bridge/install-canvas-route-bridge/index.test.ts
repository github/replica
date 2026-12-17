import { describe, expect, it, onTestFinished, vi } from "vitest"

import { installCanvasRouteBridge } from "."

describe("installCanvasRouteBridge()", () => {
  it("reports history changes without another request after verifying the parent", async () => {
    const origin = "http://127.0.0.1:4321"
    const initial = { pathname: "/start", search: "?view=list", hash: "#before" }
    const initialState = { view: "list" }
    window.history.replaceState(initialState, "", "/start?view=list#before")
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})
    onTestFinished(installCanvasRouteBridge(origin))
    const otherFrame = document.createElement("iframe")
    document.body.append(otherFrame)
    onTestFinished(() => otherFrame.remove())

    const nonce = "browser-preview"
    function requestRoute(source: MessageEventSource, messageOrigin: string) {
      window.dispatchEvent(
        new MessageEvent("message", {
          source,
          origin: messageOrigin,
          data: { type: "replica:canvas:request-preview-route", nonce },
        }),
      )
    }
    function expectReport(route: typeof initial | null) {
      expect(post).toHaveBeenLastCalledWith(
        { type: "replica:canvas:preview-route", protocolVersion: 1, nonce, route },
        origin,
      )
      post.mockClear()
    }
    function nextHistoryEvent(type: "popstate" | "hashchange") {
      return new Promise<void>((resolve) => {
        window.addEventListener(type, () => resolve(), { once: true })
      })
    }

    requestRoute(window.parent, "http://127.0.0.1:9999")
    requestRoute(otherFrame.contentWindow!, origin)
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
    requestRoute(window.parent, origin)
    await Promise.resolve()
    expectReport(initial)

    const pushedState = { view: "tiles" }
    window.history.pushState(pushedState, "", "/next?view=tiles#before")
    await Promise.resolve()
    expectReport({ pathname: "/next", search: "?view=tiles", hash: "#before" })
    expect(window.history.state).toEqual(pushedState)

    const replacedState = { view: "cards" }
    window.history.replaceState(replacedState, "", "/next?view=cards#before")
    await Promise.resolve()
    expectReport({ pathname: "/next", search: "?view=cards", hash: "#before" })
    expect(window.history.state).toEqual(replacedState)

    const popped = nextHistoryEvent("popstate")
    window.history.back()
    await popped
    expectReport(initial)
    expect(window.history.state).toEqual(initialState)

    const changedHash = nextHistoryEvent("hashchange")
    window.location.hash = "after"
    await changedHash
    const lastRoute = { ...initial, hash: "#after" }
    expectReport(lastRoute)

    const overLimit = `/results?q=${"x".repeat(9_000)}#${"y".repeat(8_000)}`
    window.history.replaceState(initialState, "", overLimit)
    await Promise.resolve()
    expectReport(null)
    window.history.replaceState(initialState, "", "/start?view=list#after")
    await Promise.resolve()
    expectReport(lastRoute)
  })
})
