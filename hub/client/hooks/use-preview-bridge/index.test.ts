import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { OPTIONS_TOGGLE_EVENT } from "@utils/preview-bridge/constants"
import type { AnchorReference } from "@utils/review-anchor/types"
import type { PreviewBridgeCommand, PreviewBridgeMessage } from "@utils/preview-bridge/types"

import { usePreviewBridge } from "."

const PREVIEW_URL = "http://b1.preview.replica.localhost:19500/"
const PREVIEW_ORIGIN = new URL(PREVIEW_URL).origin
const HUB_ORIGIN = "https://hub.example.test"
const HOSTED_PREVIEW_URL =
  `${HUB_ORIGIN}/api/repositories/2001/prototypes/1/builds/7/access?` +
  new URLSearchParams({ preview_origin: PREVIEW_ORIGIN, route: "/?tab=overview#top" }).toString()
const TEMPLATE_PREVIEW_URL = HOSTED_PREVIEW_URL.replace(
  "/prototypes/1/builds/7/",
  "/template-builds/7/",
)
const NAVIGATION_READY = "replica:bridge:request-navigation-ready"
const REQUEST_ID = "00000000-0000-4000-8000-000000000001"
const PREVIEW_MOUNT = "/previews/github/2001/4001/"
const EMPTY_ANCHORS: AnchorReference[] = []
const ANCHOR_REFERENCE = {
  commentId: 1,
  originBuild: true,
  anchor: {
    schemaVersion: 1,
    kind: "element",
    route: { pathname: "/", search: "", hash: "" },
    selector: "#save",
    accessibleName: "Save",
    tagName: "button",
    selectedText: "",
    rect: { x: 20, y: 30, width: 100, height: 32 },
    viewport: { width: 1_280, height: 720, scrollX: 0, scrollY: 0 },
    elementOffset: { x: 0.5, y: 0.5 },
  },
} satisfies AnchorReference
const READY_MESSAGE = {
  protocolVersion: 1,
  requestId: "bridge-request",
  type: "replica:bridge:ready",
  payload: { route: { pathname: "/", search: "", hash: "" } },
} satisfies PreviewBridgeMessage

function renderHostedPreviewBridge({
  previewUrl = HOSTED_PREVIEW_URL,
  reviewEnabled = true,
  previewTheme = "light",
  anchors = EMPTY_ANCHORS,
  frameOrigin = PREVIEW_ORIGIN,
}: {
  previewUrl?: string
  reviewEnabled?: boolean
  previewTheme?: "light" | "dark"
  anchors?: AnchorReference[]
  frameOrigin?: string
} = {}) {
  const iframe = document.createElement("iframe")
  document.body.append(iframe)
  onTestFinished(() => iframe.remove())
  const frameWindow = iframe.contentWindow
  if (!frameWindow) throw new Error("Expected iframe content window")
  const iframeRef = { current: iframe }
  const postMessage = vi.spyOn(frameWindow, "postMessage").mockImplementation(() => {})
  const { result, rerender } = renderHook(
    ({ previewUrl }) =>
      usePreviewBridge({ iframeRef, previewUrl, previewTheme, anchors, reviewEnabled }),
    { initialProps: { previewUrl } },
  )

  function commandId(type: PreviewBridgeCommand["type"]) {
    const [command, targetOrigin] =
      postMessage.mock.calls.findLast(
        ([command]) => (command as PreviewBridgeCommand).type === type,
      ) ?? []
    if (!command) throw new Error(`Expected ${type} command`)
    expect(targetOrigin).toBe(frameOrigin)
    return (command as PreviewBridgeCommand).requestId
  }

  function receive(
    data: (PreviewBridgeMessage & { navigationId?: string }) | { type: string },
    { origin = frameOrigin, source }: { origin?: string; source?: Window } = {},
  ) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { origin, source: source ?? frameWindow, data }),
      )
    })
  }

  function load() {
    act(() => result.current.handleFrameLoad())
    const requestId = commandId(NAVIGATION_READY)
    expect(postMessage).toHaveBeenLastCalledWith(
      { protocolVersion: 1, requestId, type: NAVIGATION_READY, payload: {} },
      frameOrigin,
    )
    return requestId
  }

  return { result, receive, load, commandId, rerender, postMessage, iframeRef }
}

describe("usePreviewBridge()", () => {
  it("requires a scoped reply from the current frame and Build origin for hosted readiness", () => {
    const { result, receive, load, iframeRef } = renderHostedPreviewBridge()
    const previousId = load()
    receive({ ...READY_MESSAGE, requestId: previousId, navigationId: previousId })
    expect(result.current.ready).toBe(true)

    const navigationId = load()
    expect(navigationId).not.toBe(previousId)
    const ready = { ...READY_MESSAGE, requestId: navigationId, navigationId }
    receive(ready, { origin: HUB_ORIGIN })
    receive(ready, { source: window })
    receive({ ...READY_MESSAGE, requestId: previousId })
    receive({ ...READY_MESSAGE, requestId: navigationId })
    receive({ ...ready, navigationId: previousId })
    receive({ ...ready, requestId: previousId })
    receive({ ...ready, requestId: previousId, navigationId: previousId })
    expect(result.current.ready).toBe(false)
    expect(result.current.route).toBeNull()

    const originalFrame = iframeRef.current
    const replacementFrame = document.createElement("iframe")
    document.body.append(replacementFrame)
    onTestFinished(() => replacementFrame.remove())
    const replacementWindow = replacementFrame.contentWindow
    if (!replacementWindow) throw new Error("Expected replacement iframe content window")
    iframeRef.current = replacementFrame
    receive(ready, { source: replacementWindow })
    expect(result.current.ready).toBe(false)

    iframeRef.current = originalFrame
    receive(ready)
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(ready.payload.route)
  })

  it("rejects a pending reply after the access URL changes on the same Build origin", () => {
    const { result, receive, load, rerender } = renderHostedPreviewBridge()
    const previousId = load()
    rerender({ previewUrl: HOSTED_PREVIEW_URL.replace("overview", "details") })
    receive({ ...READY_MESSAGE, requestId: previousId, navigationId: previousId })
    expect(result.current.ready).toBe(false)
    expect(result.current.route).toBeNull()

    const navigationId = load()
    receive({ ...READY_MESSAGE, requestId: navigationId, navigationId })
    expect(result.current.ready).toBe(true)
  })

  it("ignores unscoped and previous-navigation anchor results but displays current anchors", () => {
    const { result, receive, load, commandId } = renderHostedPreviewBridge({
      anchors: [ANCHOR_REFERENCE],
    })
    const previousId = load()
    receive({ ...READY_MESSAGE, requestId: previousId, navigationId: previousId })
    const navigationId = load()
    receive({ ...READY_MESSAGE, requestId: navigationId, navigationId })
    const resolution = {
      commentId: ANCHOR_REFERENCE.commentId,
      status: "resolved",
      rect: { x: 20, y: 30, width: 100, height: 32 },
      point: { x: 70, y: 46 },
    } as const
    const reply = {
      protocolVersion: 1,
      requestId: commandId("replica:bridge:resolve-anchors"),
      type: "replica:bridge:anchors-resolved",
      payload: { results: [resolution] },
    } satisfies PreviewBridgeMessage
    receive(reply)
    receive({ ...reply, navigationId: previousId })
    expect(result.current.resolutions.size).toBe(0)

    receive({ ...reply, navigationId })
    expect(result.current.resolutions.get(resolution.commentId)).toEqual(resolution)
  })

  it("sends the theme but no review commands when an isolated template is ready", () => {
    const { result, receive, load, postMessage } = renderHostedPreviewBridge({
      previewUrl: TEMPLATE_PREVIEW_URL,
      reviewEnabled: false,
      previewTheme: "dark",
      anchors: [ANCHOR_REFERENCE],
    })
    const navigationId = load()
    receive({ ...READY_MESSAGE, requestId: navigationId })
    expect(result.current.ready).toBe(false)
    expect(postMessage).toHaveBeenCalledOnce()

    receive({ ...READY_MESSAGE, requestId: navigationId, navigationId })
    expect(result.current.ready).toBe(true)
    act(() => {
      result.current.startSelection()
      result.current.focusAnchor(1)
    })
    expect(result.current.selecting).toBe(false)
    expect(postMessage.mock.calls).toEqual([
      [expect.objectContaining({ type: NAVIGATION_READY }), PREVIEW_ORIGIN],
      [
        expect.objectContaining({ type: "replica:bridge:set-theme", payload: { theme: "dark" } }),
        PREVIEW_ORIGIN,
      ],
      [
        expect.objectContaining({
          type: "replica:bridge:set-options-shortcut",
          payload: { enabled: false },
        }),
        PREVIEW_ORIGIN,
      ],
    ])
  })

  it("clears hosted selection on a changed SPA route and accepts only the new selection reply", () => {
    const { result, receive, load, commandId } = renderHostedPreviewBridge()
    const initialRoute = READY_MESSAGE.payload.route
    let navigationId = load()
    function reportReady(route: typeof initialRoute) {
      navigationId = commandId(NAVIGATION_READY)
      receive({ ...READY_MESSAGE, requestId: navigationId, navigationId, payload: { route } })
    }
    function reportRoute(route: typeof initialRoute) {
      receive({
        ...READY_MESSAGE,
        type: "replica:bridge:route-changed",
        requestId: "spa-route-change",
        navigationId,
        payload: { route },
      })
    }
    const element = {
      protocolVersion: 1,
      type: "replica:bridge:element-selected",
    } as const
    reportReady(initialRoute)

    act(() => result.current.startSelection())
    const firstSelection = {
      ...element,
      requestId: commandId("replica:bridge:select-element"),
      payload: { anchor: ANCHOR_REFERENCE.anchor },
    }
    receive(firstSelection)
    receive({ ...firstSelection, navigationId: "different-navigation" })
    expect(result.current.selectedAnchor).toBeNull()
    expect(result.current.selecting).toBe(true)

    receive({ ...firstSelection, navigationId })
    expect(result.current.selectedAnchor).toEqual(firstSelection.payload.anchor)
    reportRoute(initialRoute)
    expect(result.current.selectedAnchor).toEqual(firstSelection.payload.anchor)

    const secondRoute = { ...initialRoute, search: "?tab=details" }
    reportRoute(secondRoute)
    expect(result.current.route).toEqual(secondRoute)
    expect(result.current.selectedAnchor).toBeNull()
    reportReady(secondRoute)

    act(() => result.current.startSelection())
    const pendingSelection = {
      ...firstSelection,
      navigationId,
      requestId: commandId("replica:bridge:select-element"),
      payload: { anchor: { ...ANCHOR_REFERENCE.anchor, route: secondRoute } },
    }
    expect(result.current.selecting).toBe(true)

    const finalRoute = { ...secondRoute, hash: "#summary" }
    reportRoute(finalRoute)
    expect(result.current.route).toEqual(finalRoute)
    expect(result.current.selecting).toBe(false)
    reportReady(finalRoute)
    receive(pendingSelection)
    expect(result.current.selectedAnchor).toBeNull()

    act(() => result.current.startSelection())
    const currentRequestId = commandId("replica:bridge:select-element")
    receive(pendingSelection)
    expect(result.current.selectedAnchor).toBeNull()
    expect(result.current.selecting).toBe(true)

    const currentAnchor = { ...ANCHOR_REFERENCE.anchor, route: finalRoute }
    receive({
      ...pendingSelection,
      navigationId,
      requestId: currentRequestId,
      payload: { anchor: currentAnchor },
    })
    expect(result.current.selectedAnchor).toEqual(currentAnchor)
    expect(result.current.selecting).toBe(false)
  })

  it("accepts conversation dismissal only from the trusted review-enabled frame", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow!
    const dismiss = vi.fn()
    window.addEventListener("replica:review-dismiss", dismiss)
    const { rerender, unmount } = renderHook(
      ({ reviewEnabled }) =>
        usePreviewBridge({
          iframeRef: { current: iframe },
          previewUrl: PREVIEW_URL,
          previewTheme: "light",
          anchors: EMPTY_ANCHORS,
          reviewEnabled,
        }),
      { initialProps: { reviewEnabled: true } },
    )
    function receive(origin = PREVIEW_ORIGIN, source: Window = frameWindow, payload = {}) {
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin,
            source,
            data: {
              protocolVersion: 1,
              requestId: REQUEST_ID,
              type: "replica:bridge:conversation-dismiss-requested",
              payload,
            },
          }),
        )
      })
    }
    receive("https://example.com")
    receive(PREVIEW_ORIGIN, window)
    receive(PREVIEW_ORIGIN, frameWindow, { unexpected: true })
    expect(dismiss).not.toHaveBeenCalled()
    receive()
    expect(dismiss).toHaveBeenCalledOnce()
    rerender({ reviewEnabled: false })
    receive()
    expect(dismiss).toHaveBeenCalledOnce()
    unmount()
    window.removeEventListener("replica:review-dismiss", dismiss)
    iframe.remove()
  })

  it.each([true, false])(
    "restores section fragments before reporting readiness, with review enabled %s",
    (reviewEnabled) => {
      const iframe = document.createElement("iframe")
      document.body.append(iframe)
      const frameWindow = iframe.contentWindow
      if (!frameWindow) throw new Error("Expected iframe content window")

      const commands: PreviewBridgeCommand[] = []
      vi.spyOn(frameWindow, "postMessage").mockImplementation((command: PreviewBridgeCommand) => {
        commands.push(command)
      })
      const requestedRoute = { pathname: "/", search: "?filter=active", hash: "#stations" }
      const loadedRoute = { ...requestedRoute, hash: "" }
      const { result } = renderHook(() =>
        usePreviewBridge({
          iframeRef: { current: iframe },
          previewUrl: `${PREVIEW_URL}?filter=active#stations`,
          previewTheme: "light",
          anchors: EMPTY_ANCHORS,
          reviewEnabled,
        }),
      )
      function receive(data: PreviewBridgeMessage) {
        window.dispatchEvent(
          new MessageEvent("message", {
            data,
            origin: PREVIEW_ORIGIN,
            source: frameWindow,
          }),
        )
      }

      act(() => {
        result.current.handleFrameLoad()
        receive({
          ...READY_MESSAGE,
          type: "replica:bridge:route-changed",
          payload: { route: loadedRoute },
        })
        receive({ ...READY_MESSAGE, payload: { route: loadedRoute } })
      })
      expect(result.current.ready).toBe(false)
      expect(result.current.route).toBeNull()
      const restoration = commands.find(
        (command) => command.type === "replica:bridge:restore-fragment",
      )
      if (!restoration) throw new Error("Expected fragment restoration command")
      expect(restoration.payload).toEqual({ route: requestedRoute })
      expect(commands.map((command) => command.type)).toEqual([
        "replica:bridge:request-ready",
        "replica:bridge:restore-fragment",
      ])

      act(() => {
        receive({ ...READY_MESSAGE, payload: { route: loadedRoute } })
        receive({
          ...READY_MESSAGE,
          type: "replica:bridge:route-changed",
          payload: { route: requestedRoute },
        })
      })
      expect(result.current.ready).toBe(false)
      expect(result.current.route).toBeNull()
      expect(
        commands.filter((command) => command.type === "replica:bridge:restore-fragment"),
      ).toHaveLength(1)

      act(() => {
        receive({
          ...READY_MESSAGE,
          requestId: restoration.requestId,
          payload: { route: requestedRoute },
        })
      })
      expect(result.current.ready).toBe(true)
      expect(result.current.route).toEqual(requestedRoute)

      act(() => {
        receive({
          ...READY_MESSAGE,
          type: "replica:bridge:route-changed",
          payload: { route: { ...requestedRoute, hash: "#top" } },
        })
      })
      expect(result.current.route?.hash).toBe("#top")
      act(() => {
        result.current.handleFrameLoad()
        receive({ ...READY_MESSAGE, payload: { route: loadedRoute } })
      })
      expect(result.current.ready).toBe(false)
      expect(result.current.route).toBeNull()
      expect(
        commands.filter((command) => command.type === "replica:bridge:restore-fragment"),
      ).toHaveLength(2)
    },
  )

  it.each([undefined, PREVIEW_MOUNT])(
    "restores a section on an isolated nested route with preview mount %s",
    (previewMount) => {
      const previewUrl = new URL(TEMPLATE_PREVIEW_URL)
      previewUrl.searchParams.set("route", "/gallery/details?filter=active#stations")
      const { result, receive, load, commandId, postMessage } = renderHostedPreviewBridge({
        previewUrl: previewUrl.href,
        reviewEnabled: false,
      })
      const navigationId = load()
      const route = {
        pathname: `${previewMount ?? "/"}gallery/details`,
        search: "?filter=active",
        hash: "",
      }
      const ready = {
        ...READY_MESSAGE,
        requestId: navigationId,
        navigationId,
        payload: { route },
      }
      receive({ ...ready, requestId: REQUEST_ID })
      expect(result.current.ready).toBe(false)
      expect(postMessage).toHaveBeenCalledOnce()

      if (previewMount) {
        receive({
          protocolVersion: 1,
          type: "replica:bridge:preview-mount",
          navigationId,
          requestId: navigationId,
          payload: { mount: previewMount },
        })
      }
      receive(ready)
      const requestId = commandId("replica:bridge:restore-fragment")
      const restoredRoute = { ...route, hash: "#stations" }
      expect(postMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({ requestId, payload: { route: restoredRoute } }),
        PREVIEW_ORIGIN,
      )
      expect(result.current.ready).toBe(false)
      expect(result.current.route).toBeNull()

      const restored = { ...ready, payload: { route: restoredRoute } }
      receive(restored)
      receive({ ...restored, requestId, navigationId: REQUEST_ID })
      expect(result.current.ready).toBe(false)
      expect(result.current.route).toBeNull()

      receive({ ...restored, requestId })
      expect(result.current.ready).toBe(true)
      expect(result.current.route).toEqual(restoredRoute)
      expect(result.current.previewMount).toBe(previewMount)
    },
  )

  it("ignores a preview mount not correlated to the isolated navigation", () => {
    const previewUrl = new URL(TEMPLATE_PREVIEW_URL)
    previewUrl.searchParams.set("route", "/gallery/details#stations")
    const { result, receive, load, postMessage } = renderHostedPreviewBridge({
      previewUrl: previewUrl.href,
      reviewEnabled: false,
    })
    const navigationId = load()
    const mount = {
      protocolVersion: 1,
      type: "replica:bridge:preview-mount",
      navigationId,
      requestId: navigationId,
      payload: { mount: PREVIEW_MOUNT },
    } as const
    const route = { pathname: `${PREVIEW_MOUNT}gallery/details`, search: "", hash: "" }
    receive({ ...mount, requestId: REQUEST_ID })
    receive({ ...mount, navigationId: REQUEST_ID })
    receive({ ...READY_MESSAGE, requestId: navigationId, navigationId, payload: { route } })

    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(route)
    expect(result.current.previewMount).toBeUndefined()
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:restore-fragment" }),
      PREVIEW_ORIGIN,
    )
  })

  it("accepts an isolated hash-router deep link without replaying the fragment", () => {
    const previewUrl = new URL(TEMPLATE_PREVIEW_URL)
    previewUrl.searchParams.set("route", "/gallery#/settings")
    const { result, receive, load, postMessage } = renderHostedPreviewBridge({
      previewUrl: previewUrl.href,
      reviewEnabled: false,
    })
    const navigationId = load()
    const route = { pathname: "/gallery", search: "", hash: "#/settings" }

    receive({ ...READY_MESSAGE, requestId: navigationId, navigationId, payload: { route } })

    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(route)
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:restore-fragment" }),
      PREVIEW_ORIGIN,
    )
  })

  it.each(["#/about", "#!/settings"])("loads the hash route %s without fragment replay", (hash) => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const route = { pathname: "/", search: "", hash }
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef: { current: iframe },
        previewUrl: `${PREVIEW_URL}${hash}`,
        previewTheme: "light",
        anchors: EMPTY_ANCHORS,
      }),
    )
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, payload: { route } },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(route)
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:restore-fragment" }),
      PREVIEW_ORIGIN,
    )
  })

  it("reports an application redirect without replaying the old page's section", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const route = { pathname: "/login", search: "?next=welcome", hash: "" }
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef: { current: iframe },
        previewUrl: `${PREVIEW_URL}#welcome`,
        previewTheme: "light",
        anchors: EMPTY_ANCHORS,
      }),
    )
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, payload: { route } },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(route)
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:restore-fragment" }),
      PREVIEW_ORIGIN,
    )
  })

  it("forwards only theme, route, and options messages in browse-only mode", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")
    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const onToggleSidebar = vi.fn()
    const onToggleOptions = vi.fn()
    window.addEventListener(OPTIONS_TOGGLE_EVENT, onToggleOptions)
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef: { current: iframe },
        previewUrl: PREVIEW_URL,
        previewTheme: "dark",
        anchors: [ANCHOR_REFERENCE],
        reviewEnabled: false,
        optionsShortcut: true,
        onToggleSidebar,
      }),
    )
    act(() => {
      result.current.handleFrameLoad()
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual({ pathname: "/", search: "", hash: "" })
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "replica:bridge:set-theme",
        payload: { theme: "dark" },
      }),
      PREVIEW_ORIGIN,
    )
    act(() => {
      result.current.startSelection()
      result.current.focusAnchor(1)
      result.current.clearSelection()
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }))
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }))
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "options-request",
            type: "replica:bridge:options-toggle-requested",
            payload: {},
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.selecting).toBe(false)
    expect(onToggleSidebar).not.toHaveBeenCalled()
    expect(onToggleOptions).toHaveBeenCalledOnce()
    expect(postMessage.mock.calls).toEqual([
      [expect.objectContaining({ type: "replica:bridge:request-ready" }), PREVIEW_ORIGIN],
      [expect.objectContaining({ type: "replica:bridge:set-theme" }), PREVIEW_ORIGIN],
      [
        expect.objectContaining({
          type: "replica:bridge:set-options-shortcut",
          payload: { enabled: true },
        }),
        PREVIEW_ORIGIN,
      ],
    ])
    window.removeEventListener(OPTIONS_TOGGLE_EVENT, onToggleOptions)
  })

  it("handles Shift+C in Hub and the trusted preview before and during selection but protects a selected draft", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")
    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const onToggleSidebar = vi.fn()
    const iframeRef = { current: iframe }
    const { rerender, result } = renderHook(
      ({ selectionBlocked, sidebarToggleBlocked }) =>
        usePreviewBridge({
          iframeRef,
          previewUrl: PREVIEW_URL,
          previewTheme: "light",
          anchors: EMPTY_ANCHORS,
          onToggleSidebar,
          selectionBlocked,
          sidebarToggleBlocked,
        }),
      { initialProps: { selectionBlocked: false, sidebarToggleBlocked: false } },
    )
    function previewShortcut(origin = PREVIEW_ORIGIN) {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "shortcut-request",
            type: "replica:bridge:sidebar-toggle-requested",
            payload: {},
          },
          origin,
          source: frameWindow,
        }),
      )
    }
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }))
      previewShortcut()
      previewShortcut("https://example.test")
    })
    expect(onToggleSidebar).toHaveBeenCalledTimes(2)
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:select-element" }),
      PREVIEW_ORIGIN,
    )

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }))
    })
    expect(result.current.selecting).toBe(true)
    const selection = postMessage.mock.calls
      .map(([command]) => command as PreviewBridgeCommand)
      .find((command) => command.type === "replica:bridge:select-element")!
    postMessage.mockClear()
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }))
      previewShortcut()
    })
    expect(onToggleSidebar).toHaveBeenCalledTimes(4)
    expect(result.current.selecting).toBe(true)
    expect(postMessage).not.toHaveBeenCalled()

    rerender({ selectionBlocked: true, sidebarToggleBlocked: false })
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }))
      previewShortcut()
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "shortcut-request",
            type: "replica:bridge:element-selection-requested",
            payload: {},
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(onToggleSidebar).toHaveBeenCalledTimes(6)
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:select-element" }),
      PREVIEW_ORIGIN,
    )

    rerender({ selectionBlocked: false, sidebarToggleBlocked: false })
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: selection.requestId,
            type: "replica:bridge:element-selected",
            payload: { anchor: ANCHOR_REFERENCE.anchor },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.selectedAnchor).toEqual(ANCHOR_REFERENCE.anchor)
    rerender({ selectionBlocked: true, sidebarToggleBlocked: true })
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "C", shiftKey: true }))
      previewShortcut()
    })
    expect(onToggleSidebar).toHaveBeenCalledTimes(6)
    expect(result.current.selectedAnchor).toEqual(ANCHOR_REFERENCE.anchor)
  })

  it("starts and cancels selection with C, but leaves C inside menus and dialogs alone", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")
    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef: { current: iframe },
        previewUrl: PREVIEW_URL,
        previewTheme: "light",
        anchors: EMPTY_ANCHORS,
      }),
    )
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    function posted() {
      return postMessage.mock.calls.map(([command]) => (command as PreviewBridgeCommand).type)
    }

    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    const menuItem = document.createElement("button")
    menu.append(menuItem)
    const dialog = document.createElement("dialog")
    const dialogButton = document.createElement("button")
    dialog.append(dialogButton)
    document.body.append(menu, dialog)
    act(() => {
      menuItem.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }))
      dialogButton.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }))
    })
    expect(result.current.selecting).toBe(false)
    expect(posted()).not.toContain("replica:bridge:select-element")

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }))
    })
    expect(result.current.selecting).toBe(true)
    expect(posted()).toContain("replica:bridge:select-element")
    expect(posted()).not.toContain("replica:bridge:cancel-selection")

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c" }))
    })
    expect(result.current.selecting).toBe(false)
    expect(posted()).toContain("replica:bridge:cancel-selection")
  })

  it("forwards O from the trusted preview as an options toggle", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")
    const toggled = vi.fn()
    window.addEventListener(OPTIONS_TOGGLE_EVENT, toggled)
    renderHook(() =>
      usePreviewBridge({
        iframeRef: { current: iframe },
        previewUrl: PREVIEW_URL,
        previewTheme: "light",
        anchors: EMPTY_ANCHORS,
      }),
    )
    function optionsShortcut(origin = PREVIEW_ORIGIN) {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "options-request",
            type: "replica:bridge:options-toggle-requested",
            payload: {},
          },
          origin,
          source: frameWindow,
        }),
      )
    }
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
      optionsShortcut()
      optionsShortcut("https://example.test")
    })
    expect(toggled).toHaveBeenCalledOnce()
    window.removeEventListener(OPTIONS_TOGGLE_EVENT, toggled)
    iframe.remove()
  })

  it("sends the selected theme on readiness and whenever it changes", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    const postMessage = vi.spyOn(frameWindow, "postMessage")
    const iframeRef = { current: iframe }
    const initialProps: { previewTheme: "light" | "dark" } = { previewTheme: "light" }
    const { rerender, result } = renderHook(
      ({ previewTheme }: typeof initialProps) =>
        usePreviewBridge({
          iframeRef,
          previewUrl: PREVIEW_URL,
          previewTheme,
          anchors: EMPTY_ANCHORS,
        }),
      { initialProps },
    )

    act(() => result.current.handleFrameLoad())
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "replica:bridge:set-theme",
        payload: { theme: "light" },
      }),
      PREVIEW_ORIGIN,
    )

    rerender({ previewTheme: "dark" })
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "replica:bridge:set-theme",
        payload: { theme: "dark" },
      }),
      PREVIEW_ORIGIN,
    )
  })

  it("accepts only valid messages from the selected preview frame and origin", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    const iframeRef = { current: iframe }
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef,
        previewUrl: PREVIEW_URL,
        previewTheme: "light",
        anchors: EMPTY_ANCHORS,
      }),
    )

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: "https://example.test",
          source: frameWindow,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: window,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: null,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, protocolVersion: 2 },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, requestId: "" },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, type: "replica:bridge:unknown" },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...READY_MESSAGE, payload: { ...READY_MESSAGE.payload, extra: true } },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })

    expect(result.current.ready).toBe(false)

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })

    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual({ pathname: "/", search: "", hash: "" })
  })

  it("does not report the previous Build's page while the next preview loads", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    const iframeRef = { current: iframe }
    const { result, rerender } = renderHook(
      ({ previewUrl }) =>
        usePreviewBridge({
          iframeRef,
          previewUrl,
          previewTheme: "light",
          anchors: EMPTY_ANCHORS,
        }),
      { initialProps: { previewUrl: PREVIEW_URL } },
    )

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            ...READY_MESSAGE,
            payload: { route: { pathname: "/settings", search: "?tab=profile", hash: "" } },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.route?.pathname).toBe("/settings")

    rerender({ previewUrl: "http://b2.preview.replica.localhost:19500/" })
    expect(result.current.route).toBeNull()
  })

  it("requests readiness, matches selections, and batches stored anchors", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const frameWindow = iframe.contentWindow
    if (!frameWindow) throw new Error("Expected iframe content window")

    vi.spyOn(crypto, "randomUUID").mockReturnValue(REQUEST_ID)
    const postedMessages: PreviewBridgeCommand[] = []
    const postMessage = vi
      .spyOn(frameWindow, "postMessage")
      .mockImplementation((message: PreviewBridgeCommand) => {
        postedMessages.push(message)
      })
    const iframeRef = { current: iframe }
    const onSelectionStart = vi.fn()
    const anchors = Array.from({ length: 201 }, (_, index) => ({
      ...ANCHOR_REFERENCE,
      commentId: index + 1,
    }))
    const { result } = renderHook(() =>
      usePreviewBridge({
        iframeRef,
        previewUrl: PREVIEW_URL,
        previewTheme: "light",
        anchors,
        onSelectionStart,
      }),
    )

    act(() => result.current.handleFrameLoad())
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:request-ready" }),
      PREVIEW_ORIGIN,
    )

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: READY_MESSAGE,
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })

    const resolutionMessages = postedMessages.filter(
      (message) => message.type === "replica:bridge:resolve-anchors",
    )
    expect(resolutionMessages).toHaveLength(2)

    const firstMessage = resolutionMessages[0]
    const secondMessage = resolutionMessages[1]
    if (!firstMessage || !secondMessage) throw new Error("Expected resolution batches")

    const firstPayload = firstMessage.payload
    const secondPayload = secondMessage.payload

    expect(firstPayload.replace).toBe(true)
    expect(firstPayload.anchors).toHaveLength(200)
    expect(secondPayload.replace).toBe(false)
    expect(secondPayload.anchors).toHaveLength(1)

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "bridge-request",
            type: "replica:bridge:anchors-resolved",
            payload: {
              results: [
                {
                  commentId: 1,
                  status: "resolved",
                  rect: { x: 20, y: 30, width: 100, height: 32 },
                  point: { x: 70, y: 46 },
                },
              ],
            },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.resolutions.get(1)?.status).toBe("resolved")

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "bridge-request",
            type: "replica:bridge:route-changed",
            payload: { route: { pathname: "/settings", search: "", hash: "" } },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.route).toEqual({ pathname: "/settings", search: "", hash: "" })
    expect(result.current.resolutions.size).toBe(0)

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "c" }))
    })
    expect(postedMessages.at(-1)?.type).toBe("replica:bridge:select-element")
    expect(result.current.selecting).toBe(true)
    expect(onSelectionStart).toHaveBeenCalledTimes(1)

    act(() => result.current.cancelSelection())
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: REQUEST_ID,
            type: "replica:bridge:selection-cancelled",
            payload: {},
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    const input = document.createElement("input")
    document.body.append(input)
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "h" }))
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "c" }))
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "h" }))
    })
    expect(onSelectionStart).toHaveBeenCalledTimes(1)
    input.remove()

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "shortcut-request",
            type: "replica:bridge:element-selection-requested",
            payload: {},
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(postedMessages.at(-1)?.type).toBe("replica:bridge:select-element")
    expect(result.current.selecting).toBe(true)
    expect(onSelectionStart).toHaveBeenCalledTimes(2)

    act(() => result.current.cancelSelection())
    expect(postedMessages.at(-1)?.type).toBe("replica:bridge:cancel-selection")
    expect(result.current.selecting).toBe(false)

    act(() => result.current.startSelection())
    const selectionMessage = postedMessages.find(
      (message) => message.type === "replica:bridge:select-element",
    )
    expect(selectionMessage?.requestId).toBe(REQUEST_ID)
    expect(onSelectionStart).toHaveBeenCalledTimes(3)

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: "wrong-request",
            type: "replica:bridge:element-selected",
            payload: { anchor: ANCHOR_REFERENCE.anchor },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })
    expect(result.current.selectedAnchor).toBeNull()

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: {
            protocolVersion: 1,
            requestId: REQUEST_ID,
            type: "replica:bridge:element-selected",
            payload: { anchor: ANCHOR_REFERENCE.anchor },
          },
          origin: PREVIEW_ORIGIN,
          source: frameWindow,
        }),
      )
    })

    expect(result.current.selectedAnchor).toEqual(ANCHOR_REFERENCE.anchor)
    expect(result.current.selecting).toBe(false)

    postMessage.mockClear()
    postedMessages.length = 0
    act(() => result.current.startSelection())
    expect(postMessage).not.toHaveBeenCalled()

    act(() => result.current.handleFrameLoad())
    expect(result.current.selectedAnchor).toEqual(ANCHOR_REFERENCE.anchor)

    act(() => result.current.clearSelection())
    expect(postedMessages.at(-1)?.type).toBe("replica:bridge:clear-selection")
    expect(result.current.selectedAnchor).toBeNull()
  })
})

describe("usePreviewBridge() fragment restoration", () => {
  it("does not return a shared-origin preview to a fragment after a later page load", () => {
    const { result, receive, postMessage } = renderHostedPreviewBridge({ previewUrl: PREVIEW_URL })
    function ready() {
      act(() => result.current.handleFrameLoad())
      receive({ ...READY_MESSAGE, requestId: "ready" })
    }
    ready()
    expect(result.current.ready).toBe(true)

    // A fragment-only thread route stays in the current document.
    expect(result.current.navigateTo({ pathname: "/", search: "", hash: "#/settings" })).toBe(true)
    ready()

    expect(
      postMessage.mock.calls.filter(
        ([command]) => (command as PreviewBridgeCommand).type === "replica:bridge:navigate",
      ),
    ).toHaveLength(1)
  })
})

describe("usePreviewBridge() with inline private playback", () => {
  const hubOrigin = window.location.origin
  const inlineUrl = `${hubOrigin}/api/private-preview/inline/2001/4001/00000000-0000-4000-8000-000000000003`
  const buildRoute = { pathname: `${PREVIEW_MOUNT}checkout`, search: "", hash: "" }

  function renderInline(anchors = EMPTY_ANCHORS) {
    const bridge = renderHostedPreviewBridge({
      previewUrl: inlineUrl,
      frameOrigin: hubOrigin,
      anchors,
    })
    function handshake(mount: string | null, route = buildRoute) {
      const navigationId = bridge.load()
      bridge.receive({
        protocolVersion: 1,
        requestId: navigationId,
        navigationId,
        type: "replica:bridge:preview-mount",
        payload: { mount },
      })
      bridge.receive({
        ...READY_MESSAGE,
        requestId: navigationId,
        navigationId,
        payload: { route },
      })
      return navigationId
    }
    return { ...bridge, handshake }
  }

  it("is ready only for the exact Build mount reported through the launch shell", () => {
    const { result, handshake, receive, load } = renderInline()

    // The shell has the Hub origin; a reader-origin or legacy reply is not the shell.
    const navigationId = load()
    receive(
      { ...READY_MESSAGE, requestId: navigationId, navigationId },
      { origin: "https://preview.hub.example.test" },
    )
    expect(result.current.ready).toBe(false)

    handshake(null)
    expect(result.current.ready).toBe(false)
    handshake("/previews/github/2001/4002/", {
      ...buildRoute,
      pathname: "/previews/github/2001/4002/",
    })
    expect(result.current.ready).toBe(false)
    handshake(PREVIEW_MOUNT, { ...buildRoute, pathname: "/previews/github/2001/4002/" })
    expect(result.current.ready).toBe(false)
    expect(result.current.route).toBeNull()

    handshake(PREVIEW_MOUNT)
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(buildRoute)
    expect(result.current.previewMount).toBe(PREVIEW_MOUNT)
  })

  it("restarts readiness when the launch shell reports a new reader document", () => {
    const { result, handshake, receive, commandId, postMessage } = renderInline()
    const first = handshake(PREVIEW_MOUNT)
    expect(result.current.ready).toBe(true)

    receive({ type: "replica:inline:frame-loaded" }, { origin: "https://preview.hub.example.test" })
    expect(result.current.ready).toBe(true)

    receive({ type: "replica:inline:frame-loaded" })
    expect(result.current.ready).toBe(false)
    const second = commandId(NAVIGATION_READY)
    expect(second).not.toBe(first)
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: NAVIGATION_READY, requestId: second }),
      hubOrigin,
    )
    // The previous document's reply no longer counts.
    receive({
      ...READY_MESSAGE,
      requestId: first,
      navigationId: first,
      payload: { route: buildRoute },
    })
    expect(result.current.ready).toBe(false)
  })

  it("navigates only to a page of the exact Build, through the launch shell", () => {
    const { result, handshake, postMessage } = renderInline()
    expect(result.current.navigateTo(buildRoute)).toBe(false)
    handshake(PREVIEW_MOUNT)
    postMessage.mockClear()

    for (const pathname of [
      "/previews/github/2001/4002/checkout",
      `${PREVIEW_MOUNT}../4002/`,
      "//evil.example/",
    ])
      expect(result.current.navigateTo({ ...buildRoute, pathname })).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()

    // Canvas comments save the prototype's own route, which opens inside this Build's mount.
    expect(result.current.navigateTo({ pathname: "/checkout", search: "", hash: "" })).toBe(true)
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: "replica:bridge:navigate",
        payload: { route: { pathname: `${PREVIEW_MOUNT}checkout`, search: "", hash: "" } },
      }),
      hubOrigin,
    )
    postMessage.mockClear()

    const orders = { pathname: `${PREVIEW_MOUNT}orders`, search: "?status=open", hash: "#latest" }
    expect(result.current.navigateTo(orders)).toBe(true)
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "replica:bridge:navigate", payload: { route: orders } }),
      hubOrigin,
    )
  })

  it("restarts readiness when Back returns the frame into the Build mount", () => {
    const { result, handshake, receive, commandId } = renderInline()
    const navigationId = handshake(PREVIEW_MOUNT)
    const outside = { pathname: "/previews/github/2001/4002/", search: "", hash: "" }
    function routeChanged(route: typeof buildRoute, id: string) {
      receive({
        ...READY_MESSAGE,
        type: "replica:bridge:route-changed",
        requestId: "spa-route-change",
        navigationId: id,
        payload: { route },
      })
    }

    routeChanged(outside, navigationId)
    const outsideId = commandId(NAVIGATION_READY)
    receive({
      ...READY_MESSAGE,
      requestId: outsideId,
      navigationId: outsideId,
      payload: { route: outside },
    })
    expect(result.current.ready).toBe(false)

    // A stale navigation or another out-of-mount route does not restart it.
    routeChanged(buildRoute, navigationId)
    routeChanged({ ...outside, pathname: "/previews/github/2001/4003/" }, outsideId)
    expect(commandId(NAVIGATION_READY)).toBe(outsideId)

    routeChanged(buildRoute, outsideId)
    const returnId = commandId(NAVIGATION_READY)
    expect(returnId).not.toBe(outsideId)
    expect(result.current.ready).toBe(false)
    receive({
      protocolVersion: 1,
      requestId: returnId,
      navigationId: returnId,
      type: "replica:bridge:preview-mount",
      payload: { mount: PREVIEW_MOUNT },
    })
    receive({
      ...READY_MESSAGE,
      requestId: returnId,
      navigationId: returnId,
      payload: { route: buildRoute },
    })
    expect(result.current.ready).toBe(true)
    expect(result.current.route).toEqual(buildRoute)
  })

  it("restores a requested fragment once after the page reloads without it", () => {
    const { result, handshake, postMessage } = renderInline()
    handshake(PREVIEW_MOUNT)
    const section = { pathname: `${PREVIEW_MOUNT}orders`, search: "", hash: "#latest" }
    function navigations() {
      return postMessage.mock.calls.filter(
        ([command]) => (command as PreviewBridgeCommand).type === "replica:bridge:navigate",
      )
    }

    // The mount root is sent with the slash the reader serves.
    expect(result.current.navigateTo({ ...buildRoute, pathname: PREVIEW_MOUNT.slice(0, -1) })).toBe(
      true,
    )
    expect(navigations().at(-1)?.[0]).toMatchObject({
      payload: { route: { ...buildRoute, pathname: PREVIEW_MOUNT } },
    })
    handshake(PREVIEW_MOUNT, { ...buildRoute, pathname: PREVIEW_MOUNT })

    expect(result.current.navigateTo(section)).toBe(true)
    // A reader renewal returns to the page without its fragment.
    handshake(PREVIEW_MOUNT, { ...section, hash: "" })
    expect(navigations()).toHaveLength(3)
    expect(navigations().at(-1)).toEqual([
      expect.objectContaining({ payload: { route: section } }),
      hubOrigin,
    ])

    handshake(PREVIEW_MOUNT, { ...section, hash: "" })
    expect(navigations()).toHaveLength(3)
  })

  it("drops the route and rejects anchors after the frame leaves the Build mount", () => {
    const { result, handshake, receive, commandId } = renderInline([ANCHOR_REFERENCE])
    const navigationId = handshake(PREVIEW_MOUNT)
    act(() => result.current.startSelection())
    const selection = {
      protocolVersion: 1,
      requestId: commandId("replica:bridge:select-element"),
      navigationId,
      type: "replica:bridge:element-selected",
      payload: { anchor: { ...ANCHOR_REFERENCE.anchor, route: buildRoute } },
    } as const

    const outside = { pathname: "/previews/github/2001/4002/", search: "", hash: "" }
    receive({
      ...READY_MESSAGE,
      type: "replica:bridge:route-changed",
      requestId: "spa-route-change",
      navigationId,
      payload: { route: outside },
    })
    expect(result.current.route).toBeNull()
    expect(result.current.ready).toBe(false)
    receive(selection)
    receive({ ...selection, payload: { anchor: { ...selection.payload.anchor, route: outside } } })
    expect(result.current.selectedAnchor).toBeNull()

    handshake(PREVIEW_MOUNT, outside)
    expect(result.current.ready).toBe(false)
  })
})
