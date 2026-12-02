import { runInNewContext } from "node:vm"
import type { Response } from "express"
import { describe, expect, it, vi } from "vitest"

import { privatePreviewAddress } from "../../../utils/private-preview-address/index.ts"
import { renderInlineLaunch } from "./index.ts"

const hubOrigin = "https://hub.example.com"
const readerOrigin = "https://preview.hub.example.com"
const address = privatePreviewAddress("901", "1201")!

type Listener = (event: { origin: string; source: unknown; data: unknown }) => unknown

// Runs the shell's own script with stand-in windows, so the test exercises the real relay.
function startShell() {
  let html = ""
  const response = {
    removeHeader: vi.fn(),
    setHeader: vi.fn(),
    type: () => ({ send: (body: string) => (html = body) }),
  } as unknown as Response
  renderInlineLaunch(response, { hubOrigin, readerOrigin }, address, "/grant", "intent")
  const script = html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)![1]!

  const hubPage = { postMessage: vi.fn() }
  const reader = { postMessage: vi.fn() }
  const frameListeners: Record<string, () => void> = {}
  const frame = {
    hidden: false,
    contentWindow: reader,
    addEventListener: (type: string, listener: () => void) => (frameListeners[type] = listener),
  }
  const submitted: Record<string, { value?: string; disabled?: boolean }>[] = []
  const elements: Record<string, { value?: string; disabled?: boolean }> = {
    grant: {},
    page: {},
    resume: {},
  }
  const form = { submit: vi.fn(() => submitted.push(structuredClone(elements))), elements }
  const fetch = vi.fn(() =>
    Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ grant: "ticket" }) }),
  )
  const document = {
    querySelector: () => frame,
    getElementById: () => ({ hidden: true, textContent: "" }),
    forms: [form, form],
  }
  const listeners: Listener[] = []
  runInNewContext(script, {
    document,
    addEventListener: (_type: string, listener: Listener) => listeners.push(listener),
    parent: hubPage,
    window: {},
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    fetch,
    URLSearchParams,
  })
  function receive(event: Parameters<Listener>[0]) {
    return listeners[0]!(event)
  }
  return {
    hubPage,
    reader,
    receive,
    fetch,
    submitted,
    loadReaderDocument: () => frameListeners.load!(),
  }
}

const bridgeMessage = {
  protocolVersion: 1,
  requestId: "request",
  type: "replica:bridge:request-navigation-ready",
  payload: {},
}

describe("renderInlineLaunch()", () => {
  it("relays bridge messages only between the Build page and its reader frame at exact origins", () => {
    const { hubPage, reader, receive } = startShell()

    receive({ origin: hubOrigin, source: hubPage, data: bridgeMessage })
    expect(reader.postMessage).toHaveBeenCalledExactlyOnceWith(bridgeMessage, readerOrigin)

    const ready = { ...bridgeMessage, type: "replica:bridge:ready" }
    receive({ origin: readerOrigin, source: reader, data: ready })
    expect(hubPage.postMessage).toHaveBeenCalledExactlyOnceWith(ready, hubOrigin)

    reader.postMessage.mockClear()
    hubPage.postMessage.mockClear()
    const outsider = { postMessage: vi.fn() }
    for (const event of [
      // Wrong origin or wrong window in each direction.
      { origin: readerOrigin, source: hubPage, data: bridgeMessage },
      { origin: "https://other.example.com", source: hubPage, data: bridgeMessage },
      { origin: hubOrigin, source: outsider, data: bridgeMessage },
      { origin: hubOrigin, source: reader, data: ready },
      { origin: readerOrigin, source: outsider, data: ready },
      // Only review bridge messages pass; the shell's own message type cannot be forged.
      { origin: hubOrigin, source: hubPage, data: { type: "replica:canvas:command" } },
      { origin: readerOrigin, source: reader, data: { type: "replica:inline:frame-loaded" } },
      { origin: readerOrigin, source: reader, data: ["replica:bridge:ready"] },
      { origin: readerOrigin, source: reader, data: "replica:bridge:ready" },
    ])
      receive(event)
    expect(reader.postMessage).not.toHaveBeenCalled()
    expect(hubPage.postMessage).not.toHaveBeenCalled()
  })

  it("returns a renewal's signed state to the reader with its grant, but never a launch's", async () => {
    const { reader, receive, fetch, submitted } = startShell()

    await receive({ origin: readerOrigin, source: reader, data: { continuation: "launch.state" } })
    await receive({ origin: readerOrigin, source: reader, data: { resume: "renewal.state" } })

    expect(fetch).toHaveBeenCalledTimes(2)
    // The first submission is the shell's own begin form.
    expect(submitted.slice(1).map(({ grant, resume }) => ({ grant, resume }))).toEqual([
      { grant: { value: "ticket" }, resume: { value: "", disabled: true } },
      { grant: { value: "ticket" }, resume: { value: "renewal.state", disabled: false } },
    ])
  })

  it("tells the Build page about each new reader document", () => {
    const { hubPage, loadReaderDocument } = startShell()

    loadReaderDocument()
    loadReaderDocument()

    expect(hubPage.postMessage.mock.calls).toEqual([
      [{ type: "replica:inline:frame-loaded" }, hubOrigin],
      [{ type: "replica:inline:frame-loaded" }, hubOrigin],
    ])
  })
})
