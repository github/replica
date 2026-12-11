import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { createControls } from "@utils/prototype-controls/controls.mjs"
import { controlsEnvelope } from "@utils/prototype-controls-protocol"
import { scopeProjection } from "@utils/prototype-controls-protocol/scope-projection"
import type { ReviewRoute } from "@utils/review-anchor/types"

import { BrowserPrototypePreview } from "."

function titleControls() {
  return createControls({
    version: 1,
    scope: "browserPanel",
    controls: [{ id: "title", label: "Title", type: "text", default: "Default" }],
  })
}

function previewConfig(target: URL) {
  const preview = new URL(target)
  preview.host = "127.0.0.1:4321"
  return {
    surface: "browser" as const,
    name: "Demo",
    prototypeUrl: target.href,
    previewUrl: preview.href,
  }
}

function visitWrapper(target: URL) {
  const wrapper = new URL("/browser?document=browser-document&name=Demo", window.location.origin)
  wrapper.searchParams.set("url", target.href)
  window.history.replaceState(null, "", wrapper)
}

function savedAddress() {
  return new URL(window.location.href).searchParams.get("url")
}

function previewFrame() {
  const frame = screen.getByTitle("Demo prototype")
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected a preview frame.")
  return frame
}

function attachPrototype(
  frame: HTMLIFrameElement,
  controller: ReturnType<typeof titleControls>,
  { definitionError, deferEdit = false }: { definitionError?: string; deferEdit?: boolean } = {},
) {
  const origin = new URL(frame.src).origin
  const source = frame.contentWindow!
  let routeNonce = ""
  let epoch = ""
  let sequence = 0
  let pendingEdit: (() => void) | undefined
  function send(data: unknown, sender: Pick<MessageEventInit, "origin" | "source"> = {}) {
    window.dispatchEvent(new MessageEvent("message", { origin, source, data, ...sender }))
  }
  function state(visible = true) {
    if (definitionError)
      return {
        runtimeAvailable: false,
        status: "invalid-config",
        scopes: [],
        error: definitionError,
      }

    const scope = scopeProjection(controller)
    return {
      runtimeAvailable: true,
      status: "ready",
      scopes: [{ ...scope, snapshot: { ...scope.snapshot, visible: { title: visible } } }],
    }
  }
  function sendSnapshot(visible: boolean, controlQuery?: string) {
    send({
      protocol: "replica:controls",
      version: 1,
      epoch,
      requestId: "event",
      type: "snapshot",
      sequence: ++sequence,
      state: state(visible),
      ...(controlQuery !== undefined ? { controlQuery } : {}),
    })
  }
  vi.spyOn(source, "postMessage").mockImplementation((data: unknown, target) => {
    if ((typeof target === "string" ? target : target?.targetOrigin) !== origin) return
    if (
      data &&
      typeof data === "object" &&
      "type" in data &&
      data.type === "replica:canvas:request-preview-route" &&
      "nonce" in data &&
      typeof data.nonce === "string"
    )
      routeNonce = data.nonce
    if (!controlsEnvelope(data)) return
    const { command, epoch: messageEpoch, requestId } = data
    epoch = messageEpoch
    function reply() {
      if (command?.operation === "restore" && typeof command.values?.title === "string")
        controller.restore({ title: command.values.title })
      if (command?.operation === "update" && typeof command.value === "string")
        controller.update("title", command.value)
      send({
        protocol: "replica:controls",
        version: 1,
        epoch: messageEpoch,
        requestId,
        type: "reply",
        sequence: ++sequence,
        state: state(),
      })
    }
    if (deferEdit && command?.operation === "update") pendingEdit = reply
    else queueMicrotask(reply)
  })

  return {
    finishEdit() {
      if (!pendingEdit) throw new Error("Expected an Options update from the wrapper.")
      const reply = pendingEdit
      pendingEdit = undefined
      reply()
    },
    get routeNonce() {
      return routeNonce
    },
    reportRoute(
      route: ReviewRoute | null,
      {
        nonce = routeNonce,
        protocolVersion = 1,
        ...sender
      }: Pick<MessageEventInit, "origin" | "source"> & {
        nonce?: string
        protocolVersion?: number
      } = {},
    ) {
      if (!nonce) throw new Error("Expected a route request from the wrapper.")
      send({ type: "replica:canvas:preview-route", protocolVersion, nonce, route }, sender)
    },
    hideFields() {
      sendSnapshot(false)
    },
    reportHistoryOptions(options: URLSearchParams) {
      sendSnapshot(true, options.toString())
    },
  }
}

describe("BrowserPrototypePreview()", () => {
  it("keeps the interactive frame while editing and folding Options, then restores the changed route on reload", async () => {
    vi.useFakeTimers()
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    const initial = new URL("http://localhost:3000/settings?view=compact#details")
    initial.searchParams.set("rc.browserPanel.title", JSON.stringify("Saved"))
    visitWrapper(initial)
    const config = previewConfig(initial)
    const view = render(
      <>
        <button type="button">Keep focus</button>
        <BrowserPrototypePreview config={config} />
      </>,
    )
    const frame = previewFrame()
    expect(frame).toHaveAttribute("src", config.previewUrl)
    expect(screen.queryByRole("complementary", { name: "Options" })).not.toBeInTheDocument()
    const focus = screen.getByRole("button", { name: "Keep focus" })
    act(() => focus.focus())
    const controller = titleControls()
    const prototype = attachPrototype(frame, controller)
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))

    const options = screen.getByRole("complementary", { name: "Options" })
    const collapse = within(options).getByRole("button", { name: "Collapse options" })
    expect(collapse).toHaveAttribute("aria-expanded", "true")
    expect(focus).toHaveFocus()
    expect(within(options).getByRole("textbox", { name: "Title" })).toHaveValue("Saved")
    expect(controller.getSnapshot().values.title).toBe("Saved")
    fireEvent.change(within(options).getByRole("textbox", { name: "Title" }), {
      target: { value: "A & B 🧪" },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(controller.getSnapshot().values.title).toBe("A & B 🧪")

    const frameDocument = frame.contentDocument!
    if (!frameDocument.body) {
      const documentElement = frameDocument.createElement("html")
      documentElement.append(frameDocument.createElement("body"))
      frameDocument.append(documentElement)
    }
    const action = frameDocument.createElement("button")
    const click = vi.fn()
    action.onclick = click
    frameDocument.body.append(action)
    fireEvent.click(collapse)
    expect(within(options).queryByRole("textbox", { name: "Title" })).not.toBeInTheDocument()
    expect(previewFrame()).toBe(frame)
    expect(frame.contentDocument?.contains(action)).toBe(true)
    fireEvent.click(action)
    expect(click).toHaveBeenCalledOnce()
    fireEvent.click(within(options).getByRole("button", { name: "Expand options" }))
    expect(within(options).getByRole("textbox", { name: "Title" })).toHaveValue("A & B 🧪")

    act(() => {
      prototype.reportRoute({
        pathname: "/next",
        search: "?filter=needs+review",
        hash: "#selected",
      })
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    const wrapper = new URL(window.location.href)
    expect(wrapper.searchParams.get("document")).toBe("browser-document")
    expect(wrapper.searchParams.get("name")).toBe("Demo")
    const saved = new URL(wrapper.searchParams.get("url")!)
    expect(saved.origin).toBe(initial.origin)
    expect(saved.pathname).toBe("/next")
    expect(saved.searchParams.get("filter")).toBe("needs review")
    expect(saved.searchParams.get("rc.browserPanel.title")).toBe('"A & B 🧪"')
    expect(saved.hash).toBe("#selected")
    expect(previewFrame()).toBe(frame)
    expect(frame).toHaveAttribute("src", config.previewUrl)

    act(() => prototype.hideFields())
    expect(screen.queryByRole("complementary", { name: "Options" })).not.toBeInTheDocument()
    expect(previewFrame()).toBe(frame)
    view.unmount()

    const reloadedConfig = previewConfig(saved)
    render(<BrowserPrototypePreview config={reloadedConfig} />)
    const reloadedFrame = previewFrame()
    expect(reloadedFrame).toHaveAttribute("src", reloadedConfig.previewUrl)
    attachPrototype(reloadedFrame, titleControls())
    fireEvent.load(reloadedFrame)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("A & B 🧪")
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    { order: "route first", routeFirst: true },
    { order: "Options first", routeFirst: false },
  ])(
    "saves the new route and edited Options in the same batch ($order)",
    async ({ routeFirst }) => {
      vi.useFakeTimers()
      const target = new URL("http://localhost:3000/settings?view=compact#details")
      target.searchParams.set("rc.browserPanel.title", JSON.stringify("Saved"))
      visitWrapper(target)
      render(<BrowserPrototypePreview config={previewConfig(target)} />)
      const frame = previewFrame()
      const prototype = attachPrototype(frame, titleControls(), { deferEdit: true })
      fireEvent.load(frame)
      await act(() => vi.advanceTimersByTimeAsync(0))

      const route = { pathname: "/next", search: "?filter=needs+review", hash: "#selected" }
      fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
        target: { value: "Edited & saved" },
      })
      await act(() => vi.advanceTimersByTimeAsync(0))
      await act(async () => {
        if (routeFirst) prototype.reportRoute(route)
        prototype.finishEdit()
        // Flush the bridge and save while React is still in the same batch.
        await vi.advanceTimersByTimeAsync(0)
        if (!routeFirst) prototype.reportRoute(route)
      })
      await act(() => vi.advanceTimersByTimeAsync(0))

      const expected = new URL(route.pathname + route.search + route.hash, target)
      expected.searchParams.set("rc.browserPanel.title", JSON.stringify("Edited & saved"))
      expect(new URL(window.location.href).searchParams.get("url")).toBe(expected.href)
      expect(previewFrame()).toBe(frame)
    },
  )

  it("reconnects Options without replacing the preview after a connection failure", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings")
    visitWrapper(target)
    const config = previewConfig(target)
    render(<BrowserPrototypePreview config={config} />)
    const frame = previewFrame()
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.getByRole("alert")).toBeVisible()

    attachPrototype(frame, titleControls())
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Title" })).toBeEnabled()
    expect(previewFrame()).toBe(frame)
  })

  it("replaces the iframe at the route saved in the same batch as Retry", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    target.searchParams.set("rc.browserPanel.title", JSON.stringify("Saved"))
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const error = "controls.replica.json returned HTTP 503."
    const prototype = attachPrototype(frame, titleControls(), { definitionError: error })
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("alert")).toHaveTextContent(error)

    const route = { pathname: "/next", search: "?view=tiles", hash: "#after" }
    const saved = new URL(route.pathname + route.search + route.hash, target)
    saved.searchParams.set("rc.browserPanel.title", JSON.stringify("Saved"))
    const retry = screen.getByRole("button", { name: /retry|reload/i })

    await act(async () => {
      prototype.reportRoute(route)
      expect(new URL(window.location.href).searchParams.get("url")).toBe(saved.href)
      fireEvent.click(retry)
      await vi.advanceTimersByTimeAsync(0)
    })
    const replacement = previewFrame()
    expect(replacement).not.toBe(frame)
    expect(replacement).toHaveAttribute("src", previewConfig(saved).previewUrl)
    attachPrototype(replacement, titleControls())
    fireEvent.load(replacement)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Saved")
  })

  it("keeps unsaved Options usable and retries saving to the same address", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=compact#details")
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    attachPrototype(frame, titleControls())
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))

    const before = window.location.href
    vi.spyOn(window.history, "replaceState").mockImplementationOnce(() => {
      throw new Error("History is unavailable.")
    })
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Unsaved" },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("alert")).toBeVisible()
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Unsaved")
    expect(window.location.href).toBe(before)

    fireEvent.click(screen.getByRole("button", { name: "Retry saving" }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const saved = new URL(new URL(window.location.href).searchParams.get("url")!)
    expect(saved.searchParams.get("rc.browserPanel.title")).toBe('"Unsaved"')
    expect(saved.searchParams.get("view")).toBe("compact")
    expect(saved.hash).toBe("#details")
    expect(previewFrame()).toBe(frame)
  })

  it("keeps saved Options when retrying after a definition failure", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    const titleKey = "rc.browserPanel.title"
    const savedTitle = "Saved"
    target.searchParams.set(titleKey, JSON.stringify(savedTitle))
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const definitionError = "controls.replica.json returned HTTP 503."
    const prototype = attachPrototype(frame, titleControls(), { definitionError })
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByRole("alert")).toHaveTextContent(definitionError)

    const saveError = "History is unavailable."
    vi.spyOn(window.history, "replaceState").mockImplementationOnce(() => {
      throw new Error(saveError)
    })
    const historyOptions = new URLSearchParams({ [titleKey]: JSON.stringify("History title") })
    act(() => prototype.reportHistoryOptions(historyOptions))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(savedAddress()).toBe(target.href)

    const route = { pathname: "/next", search: "?view=tiles", hash: "#after" }
    const saved = new URL(route.pathname + route.search + route.hash, target)
    saved.searchParams.set(titleKey, JSON.stringify(savedTitle))
    act(() => prototype.reportRoute(route))
    expect(savedAddress()).toBe(saved.href)
    expect(screen.getByText(saveError)).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Retry saving" }))
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(savedAddress()).toBe(saved.href)
    const replacement = previewFrame()
    expect(replacement).not.toBe(frame)
    expect(replacement).toHaveAttribute("src", previewConfig(saved).previewUrl)

    attachPrototype(replacement, titleControls())
    fireEvent.load(replacement)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue(savedTitle)
  })

  it("retries saving the latest route and shortened Options without rewriting the app query", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    target.searchParams.set("rc.browserPanel.title", JSON.stringify("a".repeat(800)))
    target.searchParams.set("rc.inactive.color", JSON.stringify("blue"))
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const controller = titleControls()
    const prototype = attachPrototype(frame, controller)
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))

    const route = { pathname: "/next", search: `?filter=${"!".repeat(13_700)}`, hash: "#after" }
    act(() => prototype.reportRoute(route))
    expect(screen.getByRole("alert")).toHaveTextContent(/address is too long to save/i)
    expect(savedAddress()).toBe(target.href)

    const title = screen.getByRole("textbox", { name: "Title" })
    const largeEdit = "b".repeat(800)
    fireEvent.change(title, { target: { value: largeEdit } })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(controller.getSnapshot().values.title).toBe(largeEdit)
    expect(savedAddress()).toBe(target.href)

    fireEvent.change(title, { target: { value: "Trimmed" } })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(controller.getSnapshot().values.title).toBe("Trimmed")
    expect(savedAddress()).toBe(target.href)
    fireEvent.click(screen.getByRole("button", { name: "Retry saving" }))
    await act(() => vi.advanceTimersByTimeAsync(0))

    const options = new URLSearchParams({
      "rc.browserPanel.title": JSON.stringify("Trimmed"),
      "rc.inactive.color": JSON.stringify("blue"),
    })
    const expected = new URL(`${route.pathname}${route.search}&${options}${route.hash}`, target)
    expect(savedAddress()).toBe(expected.href)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(previewFrame()).toBe(frame)

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "Edited again" },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    options.set("rc.browserPanel.title", JSON.stringify("Edited again"))
    expected.search = `${route.search}&${options}`
    expect(savedAddress()).toBe(expected.href)
  })

  it("saves a shorter query encoding even when its decoded values did not change", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    target.searchParams.set("rc.browserPanel.title", JSON.stringify("Preserved"))
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const prototype = attachPrototype(frame, titleControls())
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))

    const route = { pathname: "/next", search: `?filter=${"%21".repeat(5_000)}`, hash: "#after" }
    act(() => prototype.reportRoute(route))
    expect(screen.getByRole("alert")).toHaveTextContent(/address is too long to save/i)
    expect(savedAddress()).toBe(target.href)

    const search = `?filter=${"!".repeat(5_000)}`
    act(() => prototype.reportRoute({ ...route, search }))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    const saved = new URL(savedAddress()!)
    expect(saved.pathname).toBe(route.pathname)
    expect(saved.hash).toBe(route.hash)
    expect(saved.search.startsWith(`${search}&`)).toBe(true)
    expect(saved.searchParams.get("rc.browserPanel.title")).toBe('"Preserved"')
    expect(previewFrame()).toBe(frame)
  })

  it("warns about an oversized address while Options is collapsed and clears the warning after saving", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const prototype = attachPrototype(frame, titleControls())
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))
    fireEvent.click(screen.getByRole("button", { name: "Collapse options" }))

    act(() => prototype.reportRoute(null))
    expect(screen.getByRole("alert")).toHaveTextContent(/address is too long to save/i)
    expect(savedAddress()).toBe(target.href)
    expect(previewFrame()).toBe(frame)

    const route = { pathname: "/next", search: "?view=tiles", hash: "#selected" }
    act(() => prototype.reportRoute(route))
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(savedAddress()).toBe(new URL(route.pathname + route.search + route.hash, target).href)
    expect(previewFrame()).toBe(frame)
    expect(screen.getByRole("button", { name: "Expand options" })).toBeInTheDocument()
  })

  it("verifies route reports and pauses Options saves until an oversized route recovers", async () => {
    vi.useFakeTimers()
    const target = new URL("http://localhost:3000/settings?view=list#before")
    visitWrapper(target)
    render(<BrowserPrototypePreview config={previewConfig(target)} />)
    const frame = previewFrame()
    const controller = titleControls()
    const prototype = attachPrototype(frame, controller)
    fireEvent.load(frame)
    const previousNonce = prototype.routeNonce
    fireEvent.load(frame)
    await act(() => vi.advanceTimersByTimeAsync(0))

    const unverified = { pathname: "/ignored", search: "?filter=wrong", hash: "#ignored" }
    act(() => {
      prototype.reportRoute(unverified, { origin: "http://127.0.0.1:9999" })
      prototype.reportRoute(unverified, { source: window })
      prototype.reportRoute(unverified, { protocolVersion: 2 })
      prototype.reportRoute(unverified, { nonce: previousNonce })
      prototype.reportRoute({ ...unverified, pathname: "not-root-relative" })
    })
    expect(savedAddress()).toBe(target.href)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    const route = { pathname: "/next", search: "?view=tiles", hash: "#selected" }
    const reloadable = new URL(route.pathname + route.search + route.hash, target)
    act(() => prototype.reportRoute(route))
    expect(savedAddress()).toBe(reloadable.href)
    act(() => prototype.reportRoute(null))
    expect(screen.getByRole("alert")).toHaveTextContent(/address is too long to save/i)
    expect(savedAddress()).toBe(reloadable.href)

    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), {
      target: { value: "While oversized" },
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(controller.getSnapshot().values.title).toBe("While oversized")
    expect(savedAddress()).toBe(reloadable.href)

    act(() => prototype.reportRoute(route))
    expect(screen.queryByText(/address is too long to save/i)).not.toBeInTheDocument()
  })
})
