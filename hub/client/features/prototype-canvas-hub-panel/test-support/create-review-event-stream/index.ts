import { vi } from "vitest"

export function createReviewEventStream() {
  let controller: ReadableStreamDefaultController<Uint8Array>
  const cancelled = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
    },
    cancel: cancelled,
  })
  return {
    response: new Response(body, {
      headers: { "Content-Type": "application/x-ndjson" },
    }),
    cancelled,
    send(type: "ready" | "changed" | "unavailable" | "denied") {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ type })}\n`))
      return Promise.resolve()
    },
    write(chunk: string) {
      controller.enqueue(new TextEncoder().encode(chunk))
      return Promise.resolve()
    },
    close() {
      controller.close()
      return Promise.resolve()
    },
  }
}
