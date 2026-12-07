import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { PREVIEW_BRIDGE_MESSAGE_SCHEMA } from "@utils/preview-bridge/schemas"

import { createPreviewBridgeTestHarness } from "./create-preview-bridge-test-harness"

const harness = createPreviewBridgeTestHarness()
const { anchor, areaAnchor, bridgeWindow, dispatchMessage, message, postedMessages, renderFrames } =
  harness
const SCOPED_REQUEST_ID = "00000000-0000-4000-8000-000000000001"

beforeEach(() => onTestFinished(harness.close))

describe("installReplicaPreviewBridge()", () => {
  it.each(["static", "fixed", "sticky"])(
    "keeps a pin attached during document scrolling with a %s ancestor",
    async (position) => {
      const { parent, preview, postMessage } = bridgeWindow()
      preview.document.body.innerHTML = `<section style="position: ${position}"><button id="save" aria-label="Save">Save</button></section>`
      const button = preview.document.querySelector("button")!
      let top = 300
      const bounds = vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => ({
        x: 20,
        y: top,
        left: 20,
        top,
        right: 120,
        bottom: top + 32,
        width: 100,
        height: 32,
        toJSON: () => ({}),
      }))
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:resolve-anchors", {
          replace: true,
          anchors: [{ commentId: 1, originBuild: true, anchor: anchor() }],
        }),
      )
      await renderFrames(preview)
      bounds.mockClear()
      Object.defineProperty(preview, "scrollY", { configurable: true, value: 120 })
      if (position === "static") top -= 120
      preview.document.dispatchEvent(new preview.Event("scroll"))
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        payload: { results: [{ point: { x: 70, y: position === "static" ? 196 : 316 } }] },
      })
      if (position === "static") expect(bounds).not.toHaveBeenCalled()
      else expect(bounds).toHaveBeenCalled()

      top = 140
      preview.document.querySelector("section")!.dispatchEvent(new preview.Event("scroll"))
      await renderFrames(preview)
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        payload: { results: [{ point: { x: 70, y: 156 } }] },
      })
      top = 100
      preview.dispatchEvent(new preview.Event("resize"))
      await renderFrames(preview)
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        payload: { results: [{ point: { x: 70, y: 116 } }] },
      })
    },
  )

  it("forwards Escape without confusing conversation dismissal with selection cancellation", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    preview.dispatchEvent(new preview.KeyboardEvent("keydown", { key: "Escape" }))
    expect(postMessage).not.toHaveBeenCalled()
    await new Promise((resolve) => preview.setTimeout(resolve, 0))
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:conversation-dismiss-requested",
      payload: {},
    })
    expect(
      PREVIEW_BRIDGE_MESSAGE_SCHEMA.safeParse(postedMessages(postMessage).at(-1)).success,
    ).toBe(true)
    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    postMessage.mockClear()
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    )
    await new Promise((resolve) => preview.setTimeout(resolve, 0))
    expect(postedMessages(postMessage).map((entry) => (entry as { type: string }).type)).toEqual([
      "replica:bridge:selection-cancelled",
    ])
  })

  it("leaves Escape consumed by the prototype or its menus and dialogs alone", async () => {
    const { preview, postMessage } = bridgeWindow()
    preview.document.body.innerHTML = `
      <input id="search">
      <div role="dialog"><button>Close dialog</button></div>
      <div role="menu"><button>Close menu</button></div>
    `
    const search = preview.document.querySelector("input")!
    search.addEventListener("keydown", (event) => event.preventDefault())
    for (const target of preview.document.querySelectorAll("input, button")) {
      target.dispatchEvent(
        new preview.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      )
    }
    preview.dispatchEvent(
      new preview.KeyboardEvent("keydown", { key: "Escape", isComposing: true }),
    )
    await new Promise((resolve) => preview.setTimeout(resolve, 0))
    expect(postMessage).not.toHaveBeenCalled()
  })

  it.each(["prevent-default", "element"])(
    "does not forward Escape after a later window listener handles it with %s",
    async (action) => {
      const { parent, preview, postMessage } = bridgeWindow()
      preview.addEventListener("keydown", (event) => {
        if (action === "prevent-default") event.preventDefault()
        else dispatchMessage(preview, parent, message(`replica:bridge:select-${action}`))
      })
      preview.dispatchEvent(
        new preview.KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
      )
      await new Promise((resolve) => preview.setTimeout(resolve, 0))
      expect(postedMessages(postMessage)).not.toContainEqual(
        expect.objectContaining({ type: "replica:bridge:conversation-dismiss-requested" }),
      )
    },
  )

  it("keeps control parameters separate from review routes and their size limit", () => {
    const { parent, preview, postMessage } = bridgeWindow()
    preview.history.replaceState(
      {},
      "",
      `/settings?tab=profile&rc=1&rc.page.title=${"x".repeat(3000)}#section`,
    )
    dispatchMessage(preview, parent, message("replica:bridge:request-ready"))
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "replica:bridge:ready",
        payload: { route: { pathname: "/settings", search: "?tab=profile", hash: "#section" } },
      }),
      "http://replica.localhost:19500",
    )
  })

  it.each(["legacy", "scoped"])(
    "keeps default-branch previews browse-only except for O after a %s handshake",
    (handshake) => {
      const { parent, preview, postMessage } = bridgeWindow({ reviewEnabled: false })
      const request =
        handshake === "legacy"
          ? message("replica:bridge:request-ready")
          : { ...message("replica:bridge:request-navigation-ready"), requestId: SCOPED_REQUEST_ID }
      const navigation = handshake === "legacy" ? {} : { navigationId: SCOPED_REQUEST_ID }
      dispatchMessage(preview, parent, request)
      expect(postMessage.mock.lastCall).toEqual([
        {
          protocolVersion: 1,
          requestId: request.requestId,
          type: "replica:bridge:ready",
          payload: { route: { pathname: "/", search: "", hash: "" } },
          ...navigation,
        },
        "http://replica.localhost:19500",
      ])
      if (handshake === "legacy") {
        expect(postMessage.mock.lastCall?.[0]).not.toHaveProperty("navigationId")
      }
      postMessage.mockClear()

      const applicationShortcut = vi.fn()
      preview.addEventListener("keydown", applicationShortcut)
      for (const [key, shiftKey] of [
        ["c", false],
        ["h", false],
        ["C", true],
      ] as const) {
        const event = new preview.KeyboardEvent("keydown", { key, shiftKey, cancelable: true })
        preview.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
      }
      const withoutOptions = new preview.KeyboardEvent("keydown", { key: "o", cancelable: true })
      preview.dispatchEvent(withoutOptions)
      expect(withoutOptions.defaultPrevented).toBe(false)
      expect(postMessage).not.toHaveBeenCalled()
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:set-options-shortcut", { enabled: true }),
      )
      const options = new preview.KeyboardEvent("keydown", { key: "o", cancelable: true })
      preview.dispatchEvent(options)
      expect(options.defaultPrevented).toBe(true)
      expect(applicationShortcut).toHaveBeenCalledTimes(4)
      expect(postedMessages(postMessage)).toEqual([
        expect.objectContaining({ type: "replica:bridge:options-toggle-requested" }),
      ])
      postMessage.mockClear()

      dispatchMessage(preview, parent, message("replica:bridge:select-element"))
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:resolve-anchors", {
          replace: true,
          anchors: [{ commentId: 1, originBuild: true, anchor: anchor() }],
        }),
      )
      expect(preview.document.documentElement.style.cursor).toBe("")
      expect(preview.document.querySelector("[data-replica-bridge]")).toBeNull()
      expect(postMessage).not.toHaveBeenCalled()

      dispatchMessage(preview, parent, message("replica:bridge:set-theme", { theme: "dark" }))
      expect(preview.document.documentElement.dataset.replicaTheme).toBe("dark")
      preview.history.pushState({}, "", "/settings?tab=profile#name")
      expect(postMessage.mock.lastCall).toEqual([
        {
          protocolVersion: 1,
          requestId: expect.any(String) as unknown,
          type: "replica:bridge:route-changed",
          payload: { route: { pathname: "/settings", search: "?tab=profile", hash: "#name" } },
          ...navigation,
        },
        "http://replica.localhost:19500",
      ])
      if (handshake === "legacy") {
        expect(postMessage.mock.lastCall?.[0]).not.toHaveProperty("navigationId")
      }
    },
  )

  it("requires a v4 UUID to scope replies without changing the legacy ready response", () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const scoped = {
      ...message("replica:bridge:request-navigation-ready"),
      requestId: SCOPED_REQUEST_ID,
    }

    dispatchMessage(preview, parent, { ...scoped, requestId: "legacy-request-id" })
    dispatchMessage(preview, parent, {
      ...scoped,
      requestId: "00000000-0000-1000-8000-000000000001",
    })
    dispatchMessage(preview, parent, { ...scoped, payload: { extra: true } })
    expect(postMessage).not.toHaveBeenCalled()

    dispatchMessage(preview, parent, scoped)
    const ready = {
      protocolVersion: 1,
      type: "replica:bridge:ready",
      payload: { route: { pathname: "/", search: "", hash: "" } },
    }
    expect(postMessage.mock.lastCall).toEqual([
      { ...ready, requestId: SCOPED_REQUEST_ID, navigationId: SCOPED_REQUEST_ID },
      "http://replica.localhost:19500",
    ])

    const legacy = message("replica:bridge:request-ready")
    dispatchMessage(preview, parent, legacy)
    expect(postMessage.mock.lastCall).toEqual([
      { ...ready, requestId: legacy.requestId },
      "http://replica.localhost:19500",
    ])
    expect(postMessage.mock.lastCall?.[0]).not.toHaveProperty("navigationId")
    preview.history.pushState({}, "", "/settings")
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "replica:bridge:route-changed",
        navigationId: SCOPED_REQUEST_ID,
      }),
      "http://replica.localhost:19500",
    )
  })

  it("applies only validated Hub theme changes to the preview document", () => {
    const { parent, preview } = bridgeWindow()
    const changes: string[] = []
    preview.addEventListener("replica:theme-change", (event) => {
      changes.push((event as CustomEvent<{ theme: string }>).detail.theme)
    })

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:set-theme", { theme: "dark" }),
      "https://example.test",
    )
    dispatchMessage(preview, parent, message("replica:bridge:set-theme", { theme: "automatic" }))
    expect(preview.document.documentElement.style.colorScheme).toBe("")

    dispatchMessage(preview, parent, message("replica:bridge:set-theme", { theme: "dark" }))
    expect(preview.document.documentElement.style.colorScheme).toBe("dark")
    expect(preview.document.documentElement.dataset.replicaTheme).toBe("dark")
    dispatchMessage(preview, parent, message("replica:bridge:set-theme", { theme: "light" }))
    expect(preview.document.documentElement.style.colorScheme).toBe("light")
    expect(changes).toEqual(["dark", "light"])
  })

  it("restores a native section without invoking router wrappers or navigation events", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const state = { application: { selected: "stations" }, position: 3 }
    preview.history.replaceState(state, "", "/guide?view=full")
    const target = preview.document.createElement("section")
    target.id = "stations"
    const scrollIntoView = vi.fn(() => {
      expect(postedMessages(postMessage)).not.toContainEqual(
        expect.objectContaining({ type: "replica:bridge:ready" }),
      )
    })
    target.scrollIntoView = scrollIntoView
    preview.document.body.append(target)
    const routerReplaceState = vi.fn(() => {
      throw new Error("The old router must not reinterpret the fragment")
    })
    preview.history.replaceState = routerReplaceState
    preview.History.prototype.replaceState = routerReplaceState
    const navigation = vi.fn()
    preview.addEventListener("hashchange", navigation)
    preview.addEventListener("popstate", navigation)
    postMessage.mockClear()

    dispatchMessage(preview, parent, {
      ...message("replica:bridge:restore-fragment", {
        route: { pathname: "/guide", search: "?view=full", hash: "#stations" },
      }),
      requestId: "restore-stations",
    })
    expect(preview.location.hash).toBe("")
    expect(postMessage).not.toHaveBeenCalled()
    await renderFrames(preview)

    expect(preview.location.href).toBe(
      "http://b1.preview.replica.localhost:19500/guide?view=full#stations",
    )
    expect(preview.history.state).toBe(state)
    expect(routerReplaceState).not.toHaveBeenCalled()
    expect(navigation).not.toHaveBeenCalled()
    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "start",
      inline: "nearest",
      behavior: "instant",
    })
    expect(postedMessages(postMessage)).toEqual([
      expect.objectContaining({
        type: "replica:bridge:route-changed",
        payload: { route: { pathname: "/guide", search: "?view=full", hash: "#stations" } },
      }),
      {
        protocolVersion: 1,
        type: "replica:bridge:ready",
        requestId: "restore-stations",
        payload: { route: { pathname: "/guide", search: "?view=full", hash: "#stations" } },
      },
    ])
  })

  it("restores native fragments in read-only Browse mode", async () => {
    const { parent, preview, postMessage } = bridgeWindow({ reviewEnabled: false })
    const target = preview.document.createElement("section")
    target.id = "welcome"
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    preview.document.body.append(target)

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: "#welcome" },
      }),
    )
    await renderFrames(preview)

    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(preview.document.querySelector("[data-replica-bridge]")).toBeNull()
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      requestId: "request-1",
      payload: { route: { pathname: "/", search: "", hash: "#welcome" } },
    })
  })

  it.each([
    { attribute: "id", name: "café [stations]", hash: "#caf%C3%A9%20%5Bstations%5D" },
    { attribute: "name", name: 'old "contents"', hash: "#old%20%22contents%22" },
    { attribute: "id", name: "100%welcome", hash: "#100%welcome" },
  ])("resolves $attribute targets without using the fragment as a selector", async (fragment) => {
    const { parent, preview, postMessage } = bridgeWindow()
    const target = preview.document.createElement("a")
    target.setAttribute(fragment.attribute, fragment.name)
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    preview.document.body.append(target)

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: fragment.hash },
      }),
    )
    await renderFrames(preview)

    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(preview.location.hash).toBe(fragment.hash)
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      payload: { route: { pathname: "/", search: "", hash: fragment.hash } },
    })
  })

  it("prefers a DOM id over a named anchor with the same fragment", async () => {
    const { parent, preview } = bridgeWindow()
    const named = preview.document.createElement("a")
    named.setAttribute("name", "contents")
    const scrollNamed = vi.fn()
    named.scrollIntoView = scrollNamed
    const target = preview.document.createElement("section")
    target.id = "contents"
    const scrollTarget = vi.fn()
    target.scrollIntoView = scrollTarget
    preview.document.body.append(named, target)

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: "#contents" },
      }),
    )
    await renderFrames(preview)

    expect(scrollTarget).toHaveBeenCalledOnce()
    expect(scrollNamed).not.toHaveBeenCalled()
  })

  it("lets the initial application frame render before replaying the fragment", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const target = preview.document.createElement("section")
    target.id = "stations"
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    dispatchMessage(preview, parent, message("replica:bridge:request-ready"))
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      payload: { route: { pathname: "/", search: "", hash: "" } },
    })
    postMessage.mockClear()
    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: "#stations" },
      }),
    )
    preview.requestAnimationFrame(() => preview.document.body.append(target))
    expect(preview.document.getElementById("stations")).toBeNull()
    expect(preview.location.hash).toBe("")
    expect(postMessage).not.toHaveBeenCalled()
    await renderFrames(preview)

    expect(scrollIntoView).toHaveBeenCalledOnce()
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      requestId: "request-1",
      payload: { route: { pathname: "/", search: "", hash: "#stations" } },
    })
  })

  it("rejects untrusted, malformed, unbounded, and mismatched fragment requests", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const target = preview.document.createElement("section")
    target.id = "stations"
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    preview.document.body.append(target)
    const route = { pathname: "/", search: "", hash: "#stations" }
    const restore = message("replica:bridge:restore-fragment", { route })
    dispatchMessage(preview, parent, restore, "https://example.test")
    dispatchMessage(preview, preview, restore)
    for (const invalid of [
      { ...restore, protocolVersion: 2 },
      { ...restore, requestId: "" },
      { ...restore, requestId: "r".repeat(129) },
      { ...restore, extra: true },
      { ...restore, payload: { route, extra: true } },
      ...[
        null,
        { ...route, extra: true },
        { ...route, pathname: "stations" },
        { ...route, pathname: "//example.test/" },
        { ...route, pathname: "/redirected" },
        { ...route, search: "?other" },
        { ...route, hash: "" },
        { ...route, hash: "#" },
        { ...route, hash: "stations" },
        { ...route, hash: "# " },
        { ...route, hash: "#\nstations" },
        { ...route, hash: `#${"é".repeat(512)}` },
      ].map((invalidRoute) => ({ ...restore, payload: { route: invalidRoute } })),
    ]) {
      dispatchMessage(preview, parent, invalid)
    }
    await renderFrames(preview)

    expect(preview.location.pathname).toBe("/")
    expect(preview.location.search).toBe("")
    expect(preview.location.hash).toBe("")
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(postMessage).not.toHaveBeenCalled()
  })

  it.each(["#/stations", "#!stations", "#!/stations"])(
    "leaves the legitimate hash route %s to the application",
    async (hash) => {
      const { parent, preview, postMessage } = bridgeWindow()
      const target = preview.document.createElement("section")
      target.id = hash.slice(1)
      const scrollIntoView = vi.fn()
      target.scrollIntoView = scrollIntoView
      preview.document.body.append(target)
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash },
        }),
      )
      await renderFrames(preview)
      expect(preview.location.hash).toBe("")
      expect(postMessage).not.toHaveBeenCalled()

      const navigated = new Promise<void>((resolve) =>
        preview.addEventListener("hashchange", () => resolve(), { once: true }),
      )
      preview.location.hash = hash
      await navigated

      expect(preview.location.hash).toBe(hash)
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        type: "replica:bridge:route-changed",
        payload: { route: { pathname: "/", search: "", hash } },
      })
    },
  )

  it.each(["/redirected", "/?redirected=true"])(
    "does not scroll or change a page redirected to %s during initial rendering",
    async (redirect) => {
      const { parent, preview, postMessage } = bridgeWindow()
      const target = preview.document.createElement("section")
      target.id = "stations"
      const scrollIntoView = vi.fn()
      target.scrollIntoView = scrollIntoView
      preview.document.body.append(target)
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash: "#stations" },
        }),
      )
      preview.requestAnimationFrame(() => preview.history.replaceState({}, "", redirect))
      await renderFrames(preview)

      expect(preview.location.href).toBe(`http://b1.preview.replica.localhost:19500${redirect}`)
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(postedMessages(postMessage)).not.toContainEqual(
        expect.objectContaining({ type: "replica:bridge:ready" }),
      )
    },
  )

  it("navigates absent targets normally and acknowledges the hash router's settled URL", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const applicationRoute = vi.fn(() => {
      expect(preview.location.hash).toBe("#contents")
      preview.requestAnimationFrame(() => {
        preview.history.replaceState({ routed: true }, "", "/#contents-loaded")
      })
    })
    preview.addEventListener("hashchange", applicationRoute)
    const navigated = new Promise<void>((resolve) =>
      preview.addEventListener("hashchange", () => resolve(), { once: true }),
    )

    dispatchMessage(preview, parent, {
      ...message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: "#contents" },
      }),
      requestId: "restore-route",
    })
    await navigated
    expect(postedMessages(postMessage)).not.toContainEqual(
      expect.objectContaining({ type: "replica:bridge:ready" }),
    )
    await renderFrames(preview)

    expect(applicationRoute).toHaveBeenCalledOnce()
    expect(preview.location.hash).toBe("#contents-loaded")
    expect(preview.history.state).toEqual({ routed: true })
    expect(postedMessages(postMessage)).toContainEqual(
      expect.objectContaining({
        type: "replica:bridge:route-changed",
        payload: { route: { pathname: "/", search: "", hash: "#contents" } },
      }),
    )
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      requestId: "restore-route",
      payload: { route: { pathname: "/", search: "", hash: "#contents-loaded" } },
    })

    const target = preview.document.createElement("section")
    target.id = "contents"
    const scrollIntoView = vi.fn()
    target.scrollIntoView = scrollIntoView
    preview.document.body.append(target)
    await renderFrames(preview)

    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(preview.location.hash).toBe("#contents-loaded")
    expect(preview.history.state).toEqual({ routed: true })
  })

  it("retains an absent fragment in the URL and does not treat named inputs as anchors", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    const input = preview.document.createElement("input")
    input.name = "contents"
    const scrollIntoView = vi.fn()
    input.scrollIntoView = scrollIntoView
    preview.document.body.append(input)
    const navigated = new Promise<void>((resolve) =>
      preview.addEventListener("hashchange", () => resolve(), { once: true }),
    )

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:restore-fragment", {
        route: { pathname: "/", search: "", hash: "#contents" },
      }),
    )
    await navigated
    await renderFrames(preview)

    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(preview.location.hash).toBe("#contents")
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:ready",
      requestId: "request-1",
      payload: { route: { pathname: "/", search: "", hash: "#contents" } },
    })
  })

  it.each([true, false])(
    "acknowledges promptly and scrolls a later target once with reviewEnabled=%s",
    async (reviewEnabled) => {
      const { parent, preview, postMessage } = bridgeWindow({ reviewEnabled })
      const navigated = new Promise<void>((resolve) =>
        preview.addEventListener("hashchange", () => resolve(), { once: true }),
      )
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash: "#stations" },
        }),
      )
      await navigated
      await renderFrames(preview)
      expect(preview.document.getElementById("stations")).toBeNull()
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        type: "replica:bridge:ready",
        requestId: "request-1",
        payload: { route: { pathname: "/", search: "", hash: "#stations" } },
      })

      const state = { loaded: true }
      preview.history.replaceState(state, "", "/#stations")
      const replaceState = vi.spyOn(preview.history, "replaceState")
      const navigation = vi.fn()
      preview.addEventListener("hashchange", navigation)
      preview.addEventListener("popstate", navigation)
      postMessage.mockClear()
      const target = preview.document.createElement("section")
      target.id = "stations"
      const scrollIntoView = vi.fn()
      target.scrollIntoView = scrollIntoView
      preview.document.body.append(target)
      await renderFrames(preview)

      expect(scrollIntoView).toHaveBeenCalledOnce()
      expect(scrollIntoView).toHaveBeenCalledWith({
        block: "start",
        inline: "nearest",
        behavior: "instant",
      })
      expect(preview.location.hash).toBe("#stations")
      expect(preview.history.state).toBe(state)
      expect(replaceState).not.toHaveBeenCalled()
      expect(navigation).not.toHaveBeenCalled()
      expect(postMessage).not.toHaveBeenCalled()

      target.remove()
      preview.document.body.append(target)
      await renderFrames(preview)
      expect(scrollIntoView).toHaveBeenCalledOnce()
    },
  )

  it.each(["/away#stations", "/?view=other#stations", "/#welcome"])(
    "cancels a late target on navigation to %s even if the original route returns",
    async (destination) => {
      const { parent, preview, postMessage } = bridgeWindow()
      const navigated = new Promise<void>((resolve) =>
        preview.addEventListener("hashchange", () => resolve(), { once: true }),
      )
      dispatchMessage(
        preview,
        parent,
        message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash: "#stations" },
        }),
      )
      await navigated
      await renderFrames(preview)
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        type: "replica:bridge:ready",
      })

      if (destination === "/#welcome") {
        const changedHash = new Promise<void>((resolve) =>
          preview.addEventListener("hashchange", () => resolve(), { once: true }),
        )
        preview.location.hash = "#welcome"
        await changedHash
      } else {
        preview.history.pushState({}, "", destination)
      }
      preview.history.replaceState({}, "", "/#stations")
      postMessage.mockClear()
      const target = preview.document.createElement("section")
      target.id = "stations"
      const scrollIntoView = vi.fn()
      target.scrollIntoView = scrollIntoView
      preview.document.body.append(target)
      await renderFrames(preview)

      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(preview.location.hash).toBe("#stations")
      expect(postMessage).not.toHaveBeenCalled()
    },
  )

  it("retains only the latest pending fragment when restore requests are superseded", async () => {
    const { parent, preview, postMessage } = bridgeWindow()
    for (const hash of ["#stations", "#welcome"]) {
      const navigated = new Promise<void>((resolve) =>
        preview.addEventListener("hashchange", () => resolve(), { once: true }),
      )
      dispatchMessage(preview, parent, {
        ...message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash },
        }),
        requestId: `restore-${hash.slice(1)}`,
      })
      await navigated
      await renderFrames(preview)
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        type: "replica:bridge:ready",
        requestId: `restore-${hash.slice(1)}`,
      })
    }
    const stations = preview.document.createElement("section")
    stations.id = "stations"
    const scrollStations = vi.fn()
    stations.scrollIntoView = scrollStations
    const welcome = preview.document.createElement("section")
    welcome.id = "welcome"
    const scrollWelcome = vi.fn()
    welcome.scrollIntoView = scrollWelcome
    preview.document.body.append(stations, welcome)
    await renderFrames(preview)

    expect(scrollStations).not.toHaveBeenCalled()
    expect(scrollWelcome).toHaveBeenCalledOnce()
    expect(preview.location.hash).toBe("#welcome")
    preview.history.replaceState({}, "", "/#stations")
    stations.remove()
    preview.document.body.append(stations)
    await renderFrames(preview)
    expect(scrollStations).not.toHaveBeenCalled()
  })

  it.each(["queued", "navigated"])(
    "ignores superseded restore work and ACKs while the first request is %s",
    async (stage) => {
      const { parent, preview, postMessage } = bridgeWindow()
      const welcome = preview.document.createElement("section")
      welcome.id = "welcome"
      const scrollWelcome = vi.fn()
      welcome.scrollIntoView = scrollWelcome
      preview.document.body.append(welcome)
      const navigated =
        stage === "navigated"
          ? new Promise<void>((resolve) =>
              preview.addEventListener("hashchange", () => resolve(), { once: true }),
            )
          : null
      dispatchMessage(preview, parent, {
        ...message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash: "#stations" },
        }),
        requestId: "restore-stations",
      })
      if (navigated) await navigated
      dispatchMessage(preview, parent, {
        ...message("replica:bridge:restore-fragment", {
          route: { pathname: "/", search: "", hash: "#welcome" },
        }),
        requestId: "restore-welcome",
      })
      const stations = preview.document.createElement("section")
      stations.id = "stations"
      const scrollStations = vi.fn()
      stations.scrollIntoView = scrollStations
      preview.document.body.append(stations)
      await renderFrames(preview)

      expect(scrollStations).not.toHaveBeenCalled()
      expect(scrollWelcome).toHaveBeenCalledOnce()
      expect(preview.location.hash).toBe("#welcome")
      expect(postedMessages(postMessage)).not.toContainEqual(
        expect.objectContaining({
          type: "replica:bridge:ready",
          requestId: "restore-stations",
        }),
      )
      expect(postedMessages(postMessage).at(-1)).toMatchObject({
        type: "replica:bridge:ready",
        requestId: "restore-welcome",
        payload: { route: { pathname: "/", search: "", hash: "#welcome" } },
      })
    },
  )

  function pointerEvent(
    preview: ReturnType<typeof bridgeWindow>["preview"],
    type: string,
    clientX: number,
    clientY: number,
    shiftKey = false,
  ) {
    const event = new preview.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX,
      clientY,
      shiftKey,
    })
    Object.defineProperty(event, "pointerId", { value: 1 })
    return event
  }

  it("rejects commands with the wrong origin, source, version, request ID, type, or payload", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const select = message("replica:bridge:select-element")

    dispatchMessage(preview, parent, select, "https://example.test")
    dispatchMessage(preview, preview, select)
    dispatchMessage(preview, parent, { ...select, protocolVersion: 2 })
    dispatchMessage(preview, parent, { ...select, requestId: "" })
    dispatchMessage(preview, parent, { ...select, type: "replica:bridge:unknown" })
    dispatchMessage(preview, parent, { ...select, payload: { extra: true } })

    expect(preview.document.documentElement.style.cursor).toBe("")
    expect(postMessage).not.toHaveBeenCalled()
  })

  it("selects one element, limits saved details, and restores styles on Escape", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    button.setAttribute("aria-label", "Save")
    button.textContent = "Save changes"
    button.getBoundingClientRect = () => ({
      bottom: 62,
      height: 32,
      left: 20,
      right: 120,
      top: 30,
      width: 100,
      x: 20,
      y: 30,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    expect(preview.document.documentElement.style.cursor).toBe("crosshair")
    button.dispatchEvent(
      new preview.MouseEvent("pointermove", {
        bubbles: true,
        clientX: 45,
        clientY: 46,
      }),
    )
    const highlight = preview.document.querySelector<HTMLElement>(
      "[data-replica-bridge='highlight']",
    )
    expect(highlight?.style.opacity).toBe("1")
    expect(highlight?.style.transition).toBe("opacity 200ms ease-out")

    const buttonClick = vi.fn()
    button.addEventListener("click", buttonClick)
    button.dispatchEvent(pointerEvent(preview, "pointerdown", 45, 46))
    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:bridge:element-selected" }),
      expect.anything(),
    )
    button.dispatchEvent(pointerEvent(preview, "pointerup", 47, 48))
    button.dispatchEvent(new preview.MouseEvent("click", { bubbles: true, cancelable: true }))
    expect(buttonClick).not.toHaveBeenCalled()

    const selected = postedMessages(postMessage).at(-1)
    expect(selected).toMatchObject({
      protocolVersion: 1,
      requestId: "request-1",
      type: "replica:bridge:element-selected",
      payload: {
        anchor: {
          selector: "#save",
          accessibleName: "Save",
          tagName: "button",
          elementOffset: { x: 0.25, y: 0.5 },
        },
      },
    })
    expect(preview.document.documentElement.style.cursor).toBe("")
    expect(highlight?.style.opacity).toBe("0")

    postMessage.mockClear()
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "h" }),
    )
    expect(postMessage).not.toHaveBeenCalled()

    preview.document.documentElement.style.cursor = "wait"
    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
    )

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:selection-cancelled",
      requestId: "request-1",
    })
    expect(preview.document.documentElement.style.cursor).toBe("wait")
  })

  it("turns a comment press dragged past the threshold into one bounded area", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    button.setAttribute("aria-label", "Save")
    button.textContent = "Save changes"
    button.getBoundingClientRect = () => ({
      bottom: 72,
      height: 32,
      left: 20,
      right: 120,
      top: 40,
      width: 100,
      x: 20,
      y: 40,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)
    Object.defineProperty(preview.document, "elementsFromPoint", {
      value: () => [button],
    })

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    button.dispatchEvent(pointerEvent(preview, "pointerdown", 20, 40))
    button.dispatchEvent(pointerEvent(preview, "pointermove", 80, 70))
    button.dispatchEvent(pointerEvent(preview, "pointerup", 120, 100))

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:area-selected",
      payload: {
        anchor: {
          schemaVersion: 1,
          kind: "area",
          path: [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
            { x: 0, y: 1 },
            { x: 0, y: 0 },
          ],
          rect: { x: 20, y: 40, width: 100, height: 60 },
          elements: [
            {
              selector: "#save",
              accessibleName: "Save",
              tagName: "button",
              textExcerpt: "Save changes",
            },
          ],
        },
      },
    })
    const outline = preview.document.querySelector<SVGElement>(
      "[data-replica-bridge='area-highlight']",
    )
    expect(outline?.style.opacity).toBe("1")
  })

  it.each([
    [20, 7],
    [7, 20],
  ])("rejects a region only %s by %s pixels despite a wider intermediate drag", (width, height) => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    preview.document.body.append(button)

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    button.dispatchEvent(pointerEvent(preview, "pointerdown", 20, 40))
    button.dispatchEvent(pointerEvent(preview, "pointermove", 80, 90))
    button.dispatchEvent(pointerEvent(preview, "pointerup", 20 + width, 40 + height))

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:selection-failed",
      payload: { reason: "area-too-small" },
    })
  })

  it("cancels an active selection with C and leaves O to prototype menus, dialogs and shadow fields", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    preview.document.body.innerHTML = `
      <div role="menu"><button id="menu-item">Item</button></div>
      <dialog open><button id="dialog-button">Close</button></dialog>
      <div id="host"></div>
    `
    const shadowInput = preview.document.createElement("input")
    preview.document.getElementById("host")!.attachShadow({ mode: "open" }).append(shadowInput)
    dispatchMessage(preview, parent, message("replica:bridge:request-ready"))
    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:set-options-shortcut", { enabled: true }),
    )
    postMessage.mockClear()

    for (const target of [
      preview.document.getElementById("menu-item")!,
      preview.document.getElementById("dialog-button")!,
      shadowInput,
    ]) {
      const options = new preview.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        composed: true,
        key: "o",
      })
      target.dispatchEvent(options)
      expect(options.defaultPrevented).toBe(false)
    }
    expect(postMessage).not.toHaveBeenCalled()

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    expect(preview.document.documentElement.style.cursor).toBe("crosshair")
    postMessage.mockClear()
    const cancel = new preview.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "c",
    })
    preview.document.dispatchEvent(cancel)
    expect(cancel.defaultPrevented).toBe(true)
    expect(postedMessages(postMessage).map((entry) => (entry as { type: string }).type)).toEqual([
      "replica:bridge:selection-cancelled",
    ])
    expect(preview.document.documentElement.style.cursor).toBe("")
  })

  it("requests selection with C, the sidebar with Shift+C, and options with O, and ignores H", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    const input = preview.document.createElement("input")
    preview.document.body.append(button)

    for (const key of ["c", "o"]) {
      const beforeHandshake = new preview.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key,
      })
      preview.document.dispatchEvent(beforeHandshake)
      expect(beforeHandshake.defaultPrevented).toBe(false)
    }
    expect(postMessage).not.toHaveBeenCalled()
    dispatchMessage(preview, parent, message("replica:bridge:request-ready"))
    postMessage.mockClear()

    const h = new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "h" })
    preview.document.dispatchEvent(h)
    expect(h.defaultPrevented).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()

    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "c" }),
    )
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:element-selection-requested",
    })

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    postMessage.mockClear()
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "C",
        shiftKey: true,
      }),
    )
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:sidebar-toggle-requested",
    })
    expect(preview.document.documentElement.style.cursor).toBe("crosshair")
    dispatchMessage(preview, parent, message("replica:bridge:cancel-selection"))

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:set-options-shortcut", { enabled: true }),
    )
    postMessage.mockClear()
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "o" }),
    )
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:options-toggle-requested",
    })

    postMessage.mockClear()
    preview.document.dispatchEvent(
      new preview.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "H",
        shiftKey: true,
      }),
    )
    expect(postMessage).not.toHaveBeenCalled()

    postMessage.mockClear()
    input.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "h" }),
    )
    input.dispatchEvent(
      new preview.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "c" }),
    )
    input.dispatchEvent(
      new preview.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "C",
        shiftKey: true,
      }),
    )
    expect(postMessage).not.toHaveBeenCalled()
  })

  it("treats a press that stays within the drag threshold as an element comment", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    button.getBoundingClientRect = () => ({
      bottom: 72,
      height: 32,
      left: 20,
      right: 120,
      top: 40,
      width: 100,
      x: 20,
      y: 40,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)

    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    button.dispatchEvent(pointerEvent(preview, "pointerdown", 20, 40))
    button.dispatchEvent(pointerEvent(preview, "pointermove", 25, 44))
    button.dispatchEvent(pointerEvent(preview, "pointerup", 25, 44))

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:element-selected",
      payload: { anchor: { selector: "#save" } },
    })
    expect(
      preview.document.querySelector<SVGElement>("[data-replica-bridge='area-highlight']")?.style
        .opacity ?? "0",
    ).toBe("0")
  })

  it.each([
    {
      start: [110, 90],
      end: [10, 10],
      rect: { x: 10, y: 10, width: 100, height: 80 },
      outline: "70,60 110,60 110,90 70,90 70,60",
    },
    {
      start: [10, 10],
      end: [18, 18],
      rect: { x: 10, y: 10, width: 8, height: 8 },
      outline: "10,10 70,10 70,60 10,60 10,10",
    },
  ] as const)(
    "draws a closed rectangle from $start to $end regardless of the stroke",
    ({ start, end, rect, outline }) => {
      const { parent, postMessage, preview } = bridgeWindow()
      const surface = preview.document.createElement("div")
      preview.document.body.append(surface)
      Object.defineProperty(preview.document, "elementsFromPoint", { value: () => [] })

      dispatchMessage(preview, parent, message("replica:bridge:select-element"))
      surface.dispatchEvent(pointerEvent(preview, "pointerdown", start[0], start[1]))
      surface.dispatchEvent(pointerEvent(preview, "pointermove", 300, 200))
      surface.dispatchEvent(pointerEvent(preview, "pointermove", 70, 60, true))
      expect(
        preview.document
          .querySelector("[data-replica-bridge='area-highlight'] polyline")
          ?.getAttribute("points"),
      ).toBe(outline)
      surface.dispatchEvent(pointerEvent(preview, "pointerup", end[0], end[1], true))

      const selected = PREVIEW_BRIDGE_MESSAGE_SCHEMA.parse(postedMessages(postMessage).at(-1))
      expect(selected).toMatchObject({
        type: "replica:bridge:area-selected",
        payload: {
          anchor: {
            rect,
            path: [
              { x: 0, y: 0 },
              { x: 1, y: 0 },
              { x: 1, y: 1 },
              { x: 0, y: 1 },
              { x: 0, y: 0 },
            ],
          },
        },
      })
    },
  )

  it.each(["Escape", "pointercancel"])(
    "cancels a rectangle with %s without saving a region",
    (action) => {
      const { parent, postMessage, preview } = bridgeWindow()
      const surface = preview.document.createElement("div")
      preview.document.body.append(surface)
      dispatchMessage(preview, parent, message("replica:bridge:select-element"))
      surface.dispatchEvent(pointerEvent(preview, "pointerdown", 10, 10))
      surface.dispatchEvent(pointerEvent(preview, "pointermove", 100, 100))
      if (action === "Escape") {
        preview.document.dispatchEvent(
          new preview.KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
          }),
        )
      } else {
        surface.dispatchEvent(pointerEvent(preview, "pointercancel", 100, 100))
      }
      surface.dispatchEvent(pointerEvent(preview, "pointerup", 100, 100))
      expect(postedMessages(postMessage)).toEqual([
        expect.objectContaining({ type: "replica:bridge:selection-cancelled" }),
      ])
      expect(preview.document.documentElement.style.cursor).toBe("")
      expect(
        preview.document.querySelector<SVGElement>("[data-replica-bridge='area-highlight']")?.style
          .opacity,
      ).toBe("0")
    },
  )

  it("reports pushState, replaceState, popstate, and hashchange routes", () => {
    const { postMessage, preview } = bridgeWindow()

    preview.history.pushState({}, "", "/settings")
    preview.history.replaceState({}, "", "/settings?tab=profile")
    preview.dispatchEvent(new preview.PopStateEvent("popstate"))
    preview.dispatchEvent(new preview.HashChangeEvent("hashchange"))

    const routeMessages = postedMessages(postMessage).filter(
      (entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "type" in entry &&
        entry.type === "replica:bridge:route-changed",
    )
    expect(routeMessages).toHaveLength(4)
    expect(routeMessages.at(-1)).toMatchObject({
      payload: {
        route: { pathname: "/settings", search: "?tab=profile", hash: "" },
      },
    })
  })

  it("opens a thread's page only inside this Build's mount and only for Hub", () => {
    const mount = "/previews/github/2001/4001/"
    const { parent, preview, documentNavigations } = bridgeWindow({
      mount,
      url: `http://b1.preview.replica.localhost:19500${mount}cart`,
    })
    function navigate(route: Record<string, string>, origin?: string, source = parent) {
      dispatchMessage(preview, source, message("replica:bridge:navigate", { route }), origin)
    }

    for (const pathname of [
      "/previews/github/2001/4002/cart",
      `${mount}../4002/`,
      `${mount}%2e%2e/4002/`,
      "//evil.example/",
      "/\\evil.example/",
      `${mount}a\u0000b`,
      "/__replica/bridge/v3.js",
      "https://evil.example/",
    ])
      navigate({ pathname, search: "", hash: "" })
    navigate({ pathname: `${mount}cart`, search: "", hash: "/checkout" })
    navigate({ pathname: `${mount}cart`, search: "", hash: "#/checkout" }, "http://evil.example")
    navigate({ pathname: `${mount}cart`, search: "", hash: "#/checkout" }, undefined, preview)
    expect(preview.location.href).toBe(`http://b1.preview.replica.localhost:19500${mount}cart`)
    expect(documentNavigations).toEqual([])

    // A hash-router route stays in this document.
    navigate({ pathname: `${mount}cart`, search: "", hash: "#/checkout" })
    expect(preview.location.hash).toBe("#/checkout")
    expect(documentNavigations).toEqual([])

    navigate({ pathname: `${mount}orders`, search: "?status=open", hash: "" })
    expect(documentNavigations).toEqual([
      `http://b1.preview.replica.localhost:19500${mount}orders?status=open`,
    ])
  })

  it("keeps Controls parameters and opens the mount root with its slash", () => {
    const mount = "/previews/github/2001/4001/"
    const origin = "http://b1.preview.replica.localhost:19500"
    const { parent, preview, documentNavigations } = bridgeWindow({
      mount,
      url: `${origin}${mount}cart?step=2&rc=1&rc.theme=dark`,
    })
    function navigate(route: Record<string, string>) {
      dispatchMessage(preview, parent, message("replica:bridge:navigate", { route }))
    }

    // Saved routes omit Controls parameters, so a fragment change stays in this document.
    navigate({ pathname: `${mount}cart`, search: "?step=2", hash: "#total" })
    expect(preview.location.href).toBe(`${origin}${mount}cart?step=2&rc=1&rc.theme=dark#total`)
    expect(documentNavigations).toEqual([])

    navigate({ pathname: `${mount}orders`, search: "?status=open", hash: "#latest" })
    navigate({ pathname: mount.slice(0, -1), search: "", hash: "" })
    expect(documentNavigations).toEqual([
      `${origin}${mount}orders?status=open&rc=1&rc.theme=dark#latest`,
      `${origin}${mount}?rc=1&rc.theme=dark`,
    ])
  })

  it("matches Canvas routes saved without the Build mount on the same page", () => {
    const mount = "/previews/github/2001/4001/"
    const { parent, postMessage, preview } = bridgeWindow({
      mount,
      url: `http://b1.preview.replica.localhost:19500${mount}#/models`,
    })
    function route(pathname: string, hash = "#/models") {
      return { pathname, search: "", hash }
    }
    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:resolve-anchors", {
        replace: true,
        anchors: [
          { commentId: 1, originBuild: true, anchor: anchor({ route: route("/") }) },
          { commentId: 2, originBuild: true, anchor: anchor({ route: route(mount) }) },
          { commentId: 3, originBuild: true, anchor: anchor({ route: route("/", "#/agents") }) },
          {
            commentId: 4,
            originBuild: false,
            anchor: anchor({ route: route("/previews/github/2001/4002/") }),
          },
        ],
      }),
    )

    const results = (
      postedMessages(postMessage).at(-1) as { payload: { results: { status: string }[] } }
    ).payload.results.map((result) => result.status)
    expect(results[0]).not.toBe("route-mismatch")
    expect(results[1]).not.toBe("route-mismatch")
    expect(results.slice(2)).toEqual(["route-mismatch", "route-mismatch"])
  })

  it("returns resolved, route-mismatched, and missing anchors and refreshes geometry", async () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    button.setAttribute("aria-label", "Save")
    let textContentReads = 0
    Object.defineProperty(button, "textContent", {
      configurable: true,
      get() {
        textContentReads += 1
        return "Save"
      },
    })
    button.getBoundingClientRect = () => ({
      bottom: 62,
      height: 32,
      left: 20,
      right: 120,
      top: 30,
      width: 100,
      x: 20,
      y: 30,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)
    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:resolve-anchors", {
        replace: true,
        anchors: [
          { commentId: 1, originBuild: true, anchor: anchor() },
          {
            commentId: 2,
            originBuild: false,
            anchor: anchor({ route: { pathname: "/other", search: "", hash: "" } }),
          },
          { commentId: 3, originBuild: false, anchor: anchor({ selector: "#missing" }) },
          {
            commentId: 4,
            originBuild: false,
            anchor: anchor({ rect: { x: 0, y: 0, width: 100, height: 32 } }),
          },
          {
            commentId: 5,
            originBuild: false,
            anchor: anchor({ accessibleName: "Publish" }),
          },
        ],
      }),
    )

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:anchors-resolved",
      payload: {
        results: [
          {
            commentId: 1,
            status: "resolved",
            rect: { x: 20, y: 30, width: 100, height: 32 },
            point: { x: 70, y: 46 },
          },
          { commentId: 2, status: "route-mismatch" },
          { commentId: 3, status: "moved" },
          { commentId: 4, status: "moved" },
          { commentId: 5, status: "changed" },
        ],
      },
    })
    expect(textContentReads).toBe(0)

    postMessage.mockClear()
    preview.dispatchEvent(new preview.Event("resize"))
    await new Promise<void>((resolve) => preview.requestAnimationFrame(() => resolve()))

    expect(
      postedMessages(postMessage).some(
        (entry) =>
          typeof entry === "object" &&
          entry !== null &&
          "type" in entry &&
          entry.type === "replica:bridge:anchors-resolved",
      ),
    ).toBe(true)
    expect(textContentReads).toBe(0)
  })

  it("resolves original, moved, changed, and missing area anchors without guessing", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const savedFreehand = areaAnchor({
      path: [
        { x: 0, y: 0 },
        { x: 0.4, y: 0.7 },
        { x: 1, y: 1 },
      ],
    })
    const button = preview.document.createElement("button")
    button.id = "save"
    button.setAttribute("aria-label", "Save")
    button.textContent = "Save changes"
    button.getBoundingClientRect = () => ({
      bottom: 162,
      height: 32,
      left: 220,
      right: 320,
      top: 130,
      width: 100,
      x: 220,
      y: 130,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)
    const cancelButton = preview.document.createElement("button")
    cancelButton.id = "cancel"
    cancelButton.setAttribute("aria-label", "Cancel")
    cancelButton.textContent = "Cancel"
    cancelButton.getBoundingClientRect = () => ({
      bottom: 232,
      height: 32,
      left: 600,
      right: 650,
      top: 200,
      width: 50,
      x: 600,
      y: 200,
      toJSON: () => ({}),
    })
    preview.document.body.append(cancelButton)

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:resolve-anchors", {
        replace: true,
        anchors: [
          { commentId: 1, originBuild: true, anchor: savedFreehand },
          { commentId: 2, originBuild: false, anchor: savedFreehand },
          {
            commentId: 3,
            originBuild: false,
            anchor: areaAnchor({
              elements: [
                {
                  selector: "#save",
                  accessibleName: "Publish",
                  tagName: "button",
                  role: "",
                  textExcerpt: "Publish changes",
                  rect: { x: 20, y: 30, width: 100, height: 32 },
                },
              ],
            }),
          },
          {
            commentId: 4,
            originBuild: false,
            anchor: areaAnchor({
              elements: [
                {
                  selector: "#missing",
                  accessibleName: "",
                  tagName: "section",
                  role: "",
                  textExcerpt: "",
                  rect: { x: 20, y: 30, width: 100, height: 32 },
                },
              ],
            }),
          },
          {
            commentId: 5,
            originBuild: false,
            anchor: areaAnchor({
              elements: [
                {
                  selector: "#save",
                  accessibleName: "Save",
                  tagName: "button",
                  role: "",
                  textExcerpt: "Save changes",
                  rect: { x: 20, y: 30, width: 100, height: 32 },
                },
                {
                  selector: "#cancel",
                  accessibleName: "Cancel",
                  tagName: "button",
                  role: "",
                  textExcerpt: "Cancel",
                  rect: { x: 140, y: 30, width: 100, height: 32 },
                },
              ],
            }),
          },
        ],
      }),
    )

    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      payload: {
        results: [
          {
            commentId: 1,
            status: "resolved",
            rect: { x: 20, y: 30, width: 100, height: 60 },
          },
          {
            commentId: 2,
            status: "moved",
            rect: { x: 220, y: 130, width: 100, height: 60 },
          },
          { commentId: 3, status: "changed" },
          { commentId: 4, status: "missing" },
          { commentId: 5, status: "changed" },
        ],
      },
    })
  })

  it("clears a timed focus highlight before element selection begins", () => {
    const { parent, preview } = bridgeWindow()
    const button = preview.document.createElement("button")
    button.id = "save"
    button.setAttribute("aria-label", "Save")
    button.scrollIntoView = vi.fn()
    button.getBoundingClientRect = () => ({
      bottom: 62,
      height: 32,
      left: 20,
      right: 120,
      top: 30,
      width: 100,
      x: 20,
      y: 30,
      toJSON: () => ({}),
    })
    preview.document.body.append(button)
    const clearTimeout = vi.spyOn(preview, "clearTimeout")

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:resolve-anchors", {
        replace: true,
        anchors: [{ commentId: 1, originBuild: true, anchor: anchor() }],
      }),
    )
    dispatchMessage(preview, parent, message("replica:bridge:focus-anchor", { commentId: 1 }))
    dispatchMessage(preview, parent, message("replica:bridge:select-element"))
    button.dispatchEvent(new preview.MouseEvent("pointermove", { bubbles: true }))

    const highlight = preview.document.querySelector<HTMLElement>(
      "[data-replica-bridge='highlight']",
    )
    expect(clearTimeout).toHaveBeenCalled()
    expect(highlight?.style.opacity).toBe("1")
  })

  it("scrolls a resolved area into view before reporting focus", () => {
    const { parent, postMessage, preview } = bridgeWindow()
    const scrollTo = vi.fn()
    Object.defineProperty(preview, "scrollTo", { configurable: true, value: scrollTo })

    dispatchMessage(
      preview,
      parent,
      message("replica:bridge:resolve-anchors", {
        replace: true,
        anchors: [{ commentId: 1, originBuild: true, anchor: areaAnchor() }],
      }),
    )
    dispatchMessage(preview, parent, message("replica:bridge:focus-anchor", { commentId: 1 }))

    expect(scrollTo).toHaveBeenCalledWith({
      left: 0,
      top: 0,
      behavior: "auto",
    })
    expect(postedMessages(postMessage).at(-1)).toMatchObject({
      type: "replica:bridge:anchor-focused",
      payload: {
        result: {
          commentId: 1,
          status: "resolved",
          rect: { x: 20, y: 30, width: 100, height: 60 },
        },
      },
    })
  })
})
