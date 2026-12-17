import { readFile } from "node:fs/promises"
import { URL as FileURL } from "node:url"
import { expect, it, onTestFinished, vi } from "vitest"

import { controlsEnvelope } from "@utils/prototype-controls-protocol"

it("keeps a long app query and live Options in the shipped canvas bridge", async () => {
  const origin = "http://127.0.0.1:4321"
  const search = `?filter=${"!".repeat(13_700)}&view=tiles`
  const titleKey = "rc.canvasPage.title"
  const appOwnedKey = "rc.canvasPage.panel"
  const previousState = { cursor: 0 }
  const previousTitle = "Earlier title"
  const previousOptions = new URLSearchParams({
    rc: "1",
    [titleKey]: JSON.stringify(previousTitle),
    [appOwnedKey]: JSON.stringify("hidden"),
  })
  window.history.replaceState(previousState, "", `/previous${search}&${previousOptions}#saved`)
  const initialState = { cursor: 1 }
  window.history.pushState(initialState, "", `/start${search}#before`)
  const input = document.createElement("input")
  input.id = "preview-title"
  document.body.append(input)
  vi.spyOn(input, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 200, 30))
  const writePanel = vi.fn()
  vi.stubGlobal("previewPanel", { read: () => "open", write: writePanel })
  const declaration = {
    version: 1,
    scope: "canvasPage",
    controls: [
      {
        id: "title",
        label: "Title",
        type: "text",
        default: "Default",
        binding: { type: "field", selector: "#preview-title" },
      },
      {
        id: "panel",
        label: "Panel",
        type: "text",
        default: "closed",
        binding: {
          type: "api",
          object: "previewPanel",
          read: "read",
          write: "write",
          pollMs: 250,
          initial: "app",
        },
      },
    ],
  }
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(declaration)))
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete")
  const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => {})

  // Load the shipped ESM asset without transforming it in Vitest's Vite mode.
  const canvasBridgeSource = await readFile(
    new FileURL(
      "../../../../../.github/extensions/replica-prototype/assets/canvas-bridge.js",
      import.meta.url,
    ),
    "utf8",
  )
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(canvasBridgeSource).toString("base64")}`
  const bridge = (await import(/* @vite-ignore */ moduleUrl)) as {
    installBridge(origin: string): void
  }
  const installed = Symbol.for("replica.canvas.bridge.v1")
  const bridgeWindow = window as Window & { [installed]?: () => void }
  onTestFinished(() => bridgeWindow[installed]?.())
  bridge.installBridge(origin)

  function fromParent(data: object) {
    window.dispatchEvent(new MessageEvent("message", { origin, source: window.parent, data }))
  }
  function waitForReply(requestId: string) {
    return vi.waitFor(() => {
      const reply: unknown = post.mock.calls.find(
        ([message]) =>
          controlsEnvelope(message) && message.type === "reply" && message.requestId === requestId,
      )?.[0]
      if (!controlsEnvelope(reply)) throw new Error(`Missing Controls reply for ${requestId}.`)
      return reply
    })
  }

  const saved = "s".repeat(3_200)
  const savedQuery = new URLSearchParams({ [titleKey]: JSON.stringify(saved) }).toString()
  const controls = { protocol: "replica:controls", version: 1, epoch: "canvas-preview" }
  fromParent({ ...controls, type: "hello", requestId: "hello", controlQuery: savedQuery })
  const hello = await waitForReply("hello")
  expect(hello.state?.status).toBe("ready")
  const scope = hello.state?.scopes[0]
  if (!scope) throw new Error("The installed Controls bridge did not expose a scope.")
  fromParent({
    ...controls,
    type: "command",
    requestId: "restore",
    command: {
      operation: "restore",
      scope: declaration.scope,
      fingerprint: scope.fingerprint,
      revision: scope.snapshot.revision,
      values: { title: saved },
    },
  })
  expect((await waitForReply("restore")).error).toBeUndefined()

  const nonce = "route-observer"
  function expectReportedRoute(pathname: string, hash: string) {
    expect(post).toHaveBeenCalledWith(
      {
        type: "replica:canvas:preview-route",
        protocolVersion: 1,
        nonce,
        route: { pathname, search, hash },
      },
      origin,
    )
  }
  function expectRoute(pathname: string, hash: string, state: typeof initialState) {
    expect(window.location.search.startsWith(`${search}&`)).toBe(true)
    const params = new URLSearchParams(window.location.search)
    expect(params.get("rc")).toBe("1")
    expect(params.get(titleKey)).toBe(JSON.stringify(saved))
    expect(input.value).toBe(saved)
    expect(window.history.state).toEqual(state)
    expectReportedRoute(pathname, hash)
  }

  // The full iframe URL exceeds the report budget only because of its saved Options.
  expect(window.location.search.length).toBeGreaterThan(16_384)
  fromParent({ type: "replica:canvas:request-preview-route", nonce })
  expectRoute("/start", "#before", initialState)
  const pushedState = { cursor: 2 }
  window.history.pushState(pushedState, "", `/next${search}#selected`)
  expectRoute("/next", "#selected", pushedState)
  const replacedState = { cursor: 3 }
  window.history.replaceState(replacedState, "", `/next${search}#after`)
  expectRoute("/next", "#after", replacedState)

  window.history.back()
  await vi.waitFor(() => expect(window.location.pathname).toBe("/start"))
  window.history.back()
  await vi.waitFor(() => {
    expect(new URLSearchParams(window.location.search).has(appOwnedKey)).toBe(false)
    expectReportedRoute("/previous", "#saved")
  })
  expect(window.location.search.startsWith(`${search}&`)).toBe(true)
  const previousParams = new URLSearchParams(window.location.search)
  expect(previousParams.get("rc")).toBe("1")
  expect(previousParams.get(titleKey)).toBe(JSON.stringify(previousTitle))
  expect(window.location.hash).toBe("#saved")
  expect(window.history.state).toEqual(previousState)
  expect(writePanel).not.toHaveBeenCalled()
  expect(post).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: "replica:canvas:preview-route", route: null }),
    origin,
  )
})
