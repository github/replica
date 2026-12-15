import { runInNewContext } from "node:vm"
import type { Response } from "express"
import { describe, expect, it, vi } from "vitest"

import { privatePreviewAddress } from "../../../utils/private-preview-address/index.ts"
import { renderInlineLaunch } from "./index.ts"

const hubOrigin = "https://hub.example.com"
const readerOrigin = "https://preview.hub.example.com"
const address = privatePreviewAddress("901", "1201")!
const intentPath = "/intent"
const grantPath = "/grant"
const newTabFailure = "This prototype did not open. Open it in a new tab."
const reuse = "signed.reuse-state"

type Listener = (event: { origin: string; source: unknown; data: unknown }) => unknown
type Field = { value?: string; disabled?: boolean }

// Runs the shell's own script with stand-in windows, so the test exercises the real relay.
function startShell({ page, intentStatus = 200 }: { page?: string; intentStatus?: number } = {}) {
  vi.useFakeTimers()
  let html = ""
  const response = {
    removeHeader: vi.fn(),
    setHeader: vi.fn(),
    type: () => ({ send: (body: string) => (html = body) }),
  } as unknown as Response
  renderInlineLaunch(response, { hubOrigin, readerOrigin }, address, {
    intentPath,
    grantPath,
    reuse,
    page,
  })
  // A browser ends the script at the first `</script` followed by whitespace, `/` or `>`.
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script[\t\n\f\r />]/i)![1]!

  const hubPage = { postMessage: vi.fn() }
  const reader = { postMessage: vi.fn() }
  const frameListeners: Record<string, () => void> = {}
  const frame = {
    hidden: false,
    src: "",
    contentWindow: reader,
    addEventListener: (type: string, listener: () => void) => (frameListeners[type] = listener),
  }
  const status = { hidden: true, textContent: "" }
  function form(name: string, fields: string[]) {
    const elements: Record<string, Field> = Object.fromEntries(fields.map((field) => [field, {}]))
    const submitted: Record<string, Field>[] = []
    return {
      submitted,
      form: {
        name,
        elements,
        submit: vi.fn(() => submitted.push(structuredClone(elements))),
      },
    }
  }
  const begin = form("begin", ["intent"])
  const exchange = form("exchange", ["grant", "page", "resume"])
  type Fetch = (
    path: string,
    init: { method: string; body: URLSearchParams },
  ) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>
  const fetch = vi.fn<Fetch>((path) =>
    Promise.resolve(
      path === intentPath
        ? {
            status: intentStatus,
            ok: intentStatus === 200,
            json: () => Promise.resolve({ intent: "signed.intent" }),
          }
        : { status: 200, ok: true, json: () => Promise.resolve({ grant: "ticket" }) },
    ),
  )
  const document = {
    querySelector: () => frame,
    getElementById: () => status,
    forms: [begin.form, exchange.form],
  }
  const listeners: Listener[] = []
  runInNewContext(script, {
    document,
    addEventListener: (_type: string, listener: Listener) => listeners.push(listener),
    parent: hubPage,
    window: {},
    setTimeout,
    clearTimeout,
    fetch,
    URLSearchParams,
  })
  function receive(event: Parameters<Listener>[0]) {
    return listeners[0]!(event)
  }
  return {
    frame,
    status,
    hubPage,
    reader,
    receive,
    fetch,
    begun: begin.submitted,
    exchanged: exchange.submitted,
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
  it("first reuses the reader session and keeps a page that answers through the review bridge", async () => {
    const { frame, status, hubPage, reader, receive, fetch, begun, loadReaderDocument } =
      startShell()

    expect(frame.src).toBe(`${readerOrigin}${address.reuse}?state=${reuse}`)

    loadReaderDocument()
    await receive({ origin: hubOrigin, source: hubPage, data: bridgeMessage })
    await receive({
      origin: readerOrigin,
      source: reader,
      data: { ...bridgeMessage, type: "replica:bridge:ready" },
    })
    vi.advanceTimersByTime(60_000)

    expect(fetch).not.toHaveBeenCalled()
    expect(begun).toEqual([])
    expect(frame.hidden).toBe(false)
    expect(status.hidden).toBe(true)
  })

  it("shows the new-tab message when the reused page loads without answering from the reader", async () => {
    const { frame, status, hubPage, receive, fetch, loadReaderDocument } = startShell()

    loadReaderDocument()
    // Only the reader frame's bridge proves the page opened.
    await receive({ origin: hubOrigin, source: hubPage, data: bridgeMessage })
    vi.advanceTimersByTime(2_999)
    expect(status.hidden).toBe(true)
    vi.advanceTimersByTime(1)

    expect(frame.hidden).toBe(true)
    expect(status).toEqual({ hidden: false, textContent: newTabFailure })
    expect(fetch).not.toHaveBeenCalled()
  })

  it("keeps watching a reused page through a renewal until the reader answers", async () => {
    const { status, reader, receive, exchanged, loadReaderDocument } = startShell()

    // The reused page renewed its ended session before its review bridge answered.
    await receive({ origin: readerOrigin, source: reader, data: { resume: "renewal.state" } })
    expect(exchanged).toHaveLength(1)
    loadReaderDocument()
    vi.advanceTimersByTime(3_000)

    expect(status).toEqual({ hidden: false, textContent: newTabFailure })
  })

  it("shows the new-tab message when the reused page never loads", () => {
    const { frame, status } = startShell()

    vi.advanceTimersByTime(19_999)
    expect(status.hidden).toBe(true)
    vi.advanceTimersByTime(1)

    expect(frame.hidden).toBe(true)
    expect(status).toEqual({ hidden: false, textContent: newTabFailure })
  })

  it("runs one full launch when the reader asks for it and never retries", async () => {
    const { frame, status, reader, receive, fetch, begun, exchanged } = startShell()

    await receive({ origin: readerOrigin, source: reader, data: { launch: "required" } })

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      intentPath,
      expect.objectContaining({ method: "POST" }),
    )
    expect(Object.fromEntries(fetch.mock.calls[0]![1].body)).toEqual({ start: "inline" })
    expect(begun).toEqual([{ intent: { value: "signed.intent" } }])

    // The launch's own page still could not be served, so the shell stops instead of looping.
    await receive({ origin: readerOrigin, source: reader, data: { launch: "required" } })

    expect(fetch).toHaveBeenCalledOnce()
    expect(begun).toHaveLength(1)
    expect(exchanged).toEqual([])
    expect(frame.hidden).toBe(true)
    expect(status).toEqual({ hidden: false, textContent: newTabFailure })
  })

  it("shows the new-tab message when a launch's reader frame loads without a signed state", async () => {
    const { status, reader, receive, loadReaderDocument } = startShell()
    await receive({ origin: readerOrigin, source: reader, data: { launch: "required" } })

    loadReaderDocument()
    vi.advanceTimersByTime(2_999)
    expect(status.hidden).toBe(true)
    vi.advanceTimersByTime(1)

    expect(status).toEqual({ hidden: false, textContent: newTabFailure })
  })

  it("stops watching for a reused page once the reader asks for a launch", async () => {
    const { frame, status, reader, receive, exchanged, loadReaderDocument } = startShell()

    await receive({ origin: readerOrigin, source: reader, data: { launch: "required" } })
    await receive({ origin: readerOrigin, source: reader, data: { continuation: "launch.state" } })
    expect(exchanged).toHaveLength(1)
    loadReaderDocument()
    vi.advanceTimersByTime(60_000)

    expect(frame.hidden).toBe(false)
    expect(status.hidden).toBe(true)
  })

  it("ignores a launch request from outside its reader frame", async () => {
    const { status, hubPage, reader, receive, fetch, begun } = startShell()

    for (const event of [
      { origin: "https://other.example.com", source: reader, data: { launch: "required" } },
      { origin: readerOrigin, source: { postMessage: vi.fn() }, data: { launch: "required" } },
      { origin: hubOrigin, source: hubPage, data: { launch: "required" } },
    ])
      await receive(event)

    expect(fetch).not.toHaveBeenCalled()
    expect(begun).toEqual([])
    expect(status.hidden).toBe(true)
  })

  it.each([
    { intentStatus: 401, message: /sign in to hub/i },
    { intentStatus: 404, message: /cannot open here/i },
    { intentStatus: 409, message: /does not support private previews/i },
  ])(
    "explains a launch Hub refuses with $intentStatus instead of starting it",
    async ({ intentStatus, message }) => {
      const { frame, status, reader, receive, begun } = startShell({ intentStatus })

      await receive({ origin: readerOrigin, source: reader, data: { launch: "required" } })

      expect(begun).toEqual([])
      expect(frame.hidden).toBe(true)
      expect(status.hidden).toBe(false)
      expect(status.textContent).toMatch(message)
    },
  )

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

  it("hands the reader a requested page that contains a closing script tag", async () => {
    const page = "/a</script><p>x"
    const { reader, receive, exchanged } = startShell({ page })

    await receive({ origin: readerOrigin, source: reader, data: { continuation: "launch.state" } })

    expect(exchanged[0]!.page).toEqual({ value: page, disabled: false })
  })

  it("returns a renewal's signed state to the reader with its grant, but never a launch's", async () => {
    const { reader, receive, fetch, exchanged } = startShell()

    await receive({ origin: readerOrigin, source: reader, data: { continuation: "launch.state" } })
    await receive({ origin: readerOrigin, source: reader, data: { resume: "renewal.state" } })

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(exchanged.map(({ grant, resume }) => ({ grant, resume }))).toEqual([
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
