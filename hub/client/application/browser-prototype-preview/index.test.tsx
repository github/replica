import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { createControls } from "@utils/prototype-controls/controls.mjs"
import { controlsEnvelope } from "@utils/prototype-controls-protocol"
import { scopeProjection } from "@utils/prototype-controls-protocol/scope-projection"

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

function previewFrame() {
  const frame = screen.getByTitle("Demo prototype")
  if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected a preview frame.")
  return frame
}

function attachPrototype(frame: HTMLIFrameElement, controller: ReturnType<typeof titleControls>) {
  const origin = new URL(frame.src).origin
  const source = frame.contentWindow!
  const routeNonces = new Set<string>()
  let epoch = ""
  let sequence = 0
  function send(data: unknown) {
    window.dispatchEvent(new MessageEvent("message", { origin, source, data }))
  }
  function state(visible = true) {
    const scope = scopeProjection(controller)
    return {
      runtimeAvailable: true,
      status: "ready",
      scopes: [{ ...scope, snapshot: { ...scope.snapshot, visible: { title: visible } } }],
    }
  }
  vi.spyOn(source, "postMessage").mockImplementation((data: unknown, target) => {
    if ((typeof target === "string" ? target : target?.targetOrigin) !== origin) return
    if (
      data &&
      typeof data === "object" &&
      "type" in data &&
      data.type === "replica:canvas:request-ready" &&
      "nonce" in data &&
      typeof data.nonce === "string"
    )
      routeNonces.add(data.nonce)
    if (!controlsEnvelope(data)) return
    epoch = data.epoch
    queueMicrotask(() => {
      const command = data.command
      if (command?.operation === "restore" && typeof command.values?.title === "string")
        controller.restore({ title: command.values.title })
      if (command?.operation === "update" && typeof command.value === "string")
        controller.update("title", command.value)
      send({
        protocol: "replica:controls",
        version: 1,
        epoch: data.epoch,
        requestId: data.requestId,
        type: "reply",
        sequence: ++sequence,
        state: state(),
      })
    })
  })

  return {
    reportRoute(route: { pathname: string; search: string; hash: string }) {
      for (const nonce of routeNonces)
        send({ type: "replica:canvas:ready", protocolVersion: 1, nonce, route, replaceRoute: true })
    },
    hideFields() {
      send({
        protocol: "replica:controls",
        version: 1,
        epoch,
        requestId: "event",
        type: "snapshot",
        sequence: ++sequence,
        state: state(false),
      })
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
})
