import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { expect, it } from "vitest"

import { relayReviewEvents } from "../../../../.github/extensions/replica-prototype/relay-review-events/index.mjs"

import { withCanvas } from "../with-canvas"

it("relays a saved Hub review change through the native ticket-authenticated socket", async () => {
  await withCanvas(async ({ extension, prototypeBase, realtimeReady }) => {
    await realtimeReady
    const status = await extension.status({ register: false })
    if (status.state !== "connected") throw new Error("The paired Canvas did not connect.")
    let closeRelay: (() => void) | undefined
    const server = createServer((request, response) => {
      closeRelay = relayReviewEvents({
        request,
        response,
        hub: extension,
        status,
        isCurrent: () => Promise.resolve(true),
      })
    })
    const abort = new AbortController()
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      server.listen(0, "127.0.0.1")
      await once(server, "listening")
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/hub/events`,
        { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]) },
      )
      expect(response.status).toBe(200)
      reader = response.body!.getReader()
      const decoder = new TextDecoder()
      let pending = ""
      const frames: unknown[] = []
      async function receive(type: "ready" | "changed") {
        while (true) {
          const newline = pending.indexOf("\n")
          if (newline !== -1) {
            const frame: unknown = JSON.parse(pending.slice(0, newline))
            pending = pending.slice(newline + 1)
            frames.push(frame)
            if (
              frame !== null &&
              typeof frame === "object" &&
              "type" in frame &&
              frame.type === type
            )
              return
            expect(frames.length).toBeLessThan(10)
            continue
          }
          const chunk = await reader!.read()
          if (chunk.done) throw new Error(`The Canvas event stream ended before ${type}.`)
          pending += decoder.decode(chunk.value, { stream: true })
        }
      }
      await receive("ready")
      expect(frames).toEqual([{ type: "unavailable" }, { type: "ready" }])
      await extension.request(`${prototypeBase}/review_comments`, {
        method: "POST",
        body: {
          review_comment: {
            build_number: 1,
            body: "A saved review reaches the Canvas.",
            anchor: {
              schemaVersion: 1,
              kind: "element",
              route: { pathname: "/", search: "", hash: "" },
              selector: "#save",
              accessibleName: "Save",
              tagName: "button",
              selectedText: "",
              rect: { x: 24, y: 120, width: 120, height: 40 },
              viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
              elementOffset: { x: 0.5, y: 0.5 },
            },
          },
        },
      })
      await receive("changed")
      expect(frames.at(-1)).toEqual({ type: "changed" })
    } finally {
      try {
        await reader?.cancel()
      } finally {
        abort.abort()
        closeRelay?.()
        server.closeAllConnections()
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    }
  })
}, 30_000)
