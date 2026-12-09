import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer, get } from "node:http"
import { describe, it } from "node:test"

import { startCanvasServer } from "../start-canvas-server/index.mjs"
import { withContext } from "../test-support/with-context/index.mjs"
import { relayReviewEvents } from "./index.mjs"

function waitFor(t, condition) {
  return t.waitFor(() => assert.ok(condition()))
}

async function openRelay(t, options = {}) {
  const sockets = []
  const calls = []
  const frames = []
  const channel = "review:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
  const ticket = {
    url: "wss://hub.example.test/api/realtime",
    protocol: "replica-canvas.private-ticket",
    channel,
    ...options.ticket,
  }
  const status = {
    state: "connected",
    hubOrigin: "https://hub.example.test",
    repository: "github/replica",
    branch: "prototype",
    reviewConnectionId: "private-connection",
    prototype: { id: 1, repositoryId: 2 },
  }
  class Socket extends EventTarget {
    sent = []
    closed = false
    constructor(url, protocols) {
      super()
      this.url = String(url)
      this.protocols = protocols
      sockets.push(this)
    }
    send(data) {
      this.sent.push(JSON.parse(data))
    }
    close() {
      this.closed = true
    }
    receive(frame) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }))
    }
  }
  t.mock.method(globalThis, "WebSocket", function (url, protocols) {
    return new Socket(url, protocols)
  })
  let close
  const hub = {
    origin: status.hubOrigin,
    async request(path, requestOptions) {
      calls.push({ path, options: requestOptions })
      if (options.request) return await options.request(calls.length)
      return ticket
    },
  }
  const server = createServer((request, response) => {
    close = relayReviewEvents({
      request,
      response,
      status,
      hub,
      isCurrent: options.isCurrent ?? (() => Promise.resolve(true)),
    })
  })
  let client
  t.after(async () => {
    close?.()
    client?.destroy()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  client = get(`http://127.0.0.1:${server.address().port}/api/hub/events`)
  const [response] = await once(client, "response")
  let partial = ""
  response.setEncoding("utf8")
  response.on("data", (chunk) => {
    partial += chunk
    let newline
    while ((newline = partial.indexOf("\n")) !== -1) {
      frames.push(JSON.parse(partial.slice(0, newline)))
      partial = partial.slice(newline + 1)
    }
  })
  return {
    sockets,
    calls,
    frames,
    channel,
    ticket,
    status,
    response,
    close: () => close(),
  }
}

describe("relayReviewEvents()", () => {
  it("waits for the matching subscription and relays only credential-free invalidations", async (t) => {
    const relay = await openRelay(t)
    await waitFor(t, () => relay.sockets.length === 1 && relay.frames.length === 1)
    const socket = relay.sockets[0]
    assert.deepEqual(relay.frames, [{ type: "unavailable" }])
    assert.equal(relay.response.headers["content-type"], "application/x-ndjson")
    assert.equal(relay.response.headers["cache-control"], "no-store")
    assert.equal(socket.url, relay.ticket.url)
    assert.deepEqual(socket.protocols, ["replica-canvas.v1", relay.ticket.protocol])
    assert.deepEqual(relay.calls, [
      {
        path: "/api/canvas/repositories/2/prototypes/1/realtime_ticket",
        options: {
          method: "POST",
          expectedTarget: relay.status,
          connectionScope: { identity: relay.status.reviewConnectionId },
        },
      },
    ])
    socket.dispatchEvent(new Event("open"))
    await waitFor(t, () => socket.sent.length === 1)
    assert.deepEqual(socket.sent, [{ type: "subscribe", channel: relay.channel }])
    socket.receive({ type: "subscribed", channel: `${relay.channel}-other` })
    socket.receive({
      type: "event",
      channel: `${relay.channel}-other`,
      event: { type: "changed", payload: null },
    })
    socket.receive({
      type: "event",
      channel: relay.channel,
      event: { type: "other", payload: null },
    })
    socket.receive({
      type: "subscribed",
      channel: relay.channel,
      protocol: "private-ticket",
    })
    await waitFor(t, () => relay.frames.length === 2)
    assert.deepEqual(relay.frames, [{ type: "unavailable" }, { type: "ready" }])
    socket.receive({
      type: "event",
      channel: relay.channel,
      event: { type: "changed", payload: { body: "Private upstream comment" } },
    })
    socket.receive({
      type: "event",
      channel: relay.channel,
      event: { type: "changed", payload: null },
    })
    await waitFor(t, () => relay.frames.length === 3)
    assert.deepEqual(relay.frames, [
      { type: "unavailable" },
      { type: "ready" },
      { type: "changed" },
    ])
  })

  it("gets a fresh ticket after an outage and becomes ready again only after acknowledgement", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] })
    const relay = await openRelay(t)
    await waitFor(t, () => relay.sockets.length === 1)
    const first = relay.sockets[0]
    first.dispatchEvent(new Event("open"))
    await waitFor(t, () => first.sent.length === 1)
    first.receive({ type: "subscribed", channel: relay.channel })
    await waitFor(t, () => relay.frames.some(({ type }) => type === "ready"))
    first.dispatchEvent(Object.assign(new Event("close"), { code: 1006 }))
    await waitFor(t, () => relay.frames.at(-1)?.type === "unavailable")
    assert.equal(first.closed, true)
    t.mock.timers.tick(1000)
    await waitFor(t, () => relay.sockets.length === 2)
    assert.equal(relay.calls.length, 2)
    assert.equal(relay.frames.filter(({ type }) => type === "ready").length, 1)
    first.receive({ type: "subscribed", channel: relay.channel })
    const second = relay.sockets[1]
    second.dispatchEvent(new Event("open"))
    await waitFor(t, () => second.sent.length === 1)
    second.receive({ type: "subscribed", channel: relay.channel })
    await waitFor(t, () => relay.frames.filter(({ type }) => type === "ready").length === 2)
  })

  for (const [label, ticket] of [
    ["another origin", { url: "wss://other.example.test/api/realtime" }],
    ["a credential-bearing URL", { url: "wss://hub.example.test/api/realtime?ticket=private" }],
    ["another path", { url: "wss://hub.example.test/not-realtime" }],
    ["a malformed channel", { channel: "review:another-prototype" }],
    ["an invalid ticket protocol", { protocol: "Bearer private-token" }],
  ]) {
    it(`does not open a socket for ${label}`, async (t) => {
      const relay = await openRelay(t, { ticket })
      await waitFor(t, () => relay.frames.length === 2)
      assert.deepEqual(relay.frames, [{ type: "unavailable" }, { type: "unavailable" }])
      assert.equal(relay.sockets.length, 0)
    })
  }

  for (const denial of ["ticket 401", "ticket 403", "FORBIDDEN", "4403"]) {
    it(`stops after ${denial} without leaking upstream error details`, async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] })
      const relay = await openRelay(t, {
        request: denial.startsWith("ticket")
          ? () => {
              throw Object.assign(new Error("Private upstream details"), {
                statusCode: Number(denial.slice(-3)),
              })
            }
          : undefined,
      })
      if (!denial.startsWith("ticket")) {
        await waitFor(t, () => relay.sockets.length === 1)
        const socket = relay.sockets[0]
        if (denial === "FORBIDDEN")
          socket.receive({
            type: "error",
            code: "FORBIDDEN",
            message: "Private upstream details",
          })
        else socket.dispatchEvent(Object.assign(new Event("close"), { code: 4403 }))
      }
      await waitFor(t, () => relay.response.readableEnded)
      assert.deepEqual(relay.frames, [{ type: "unavailable" }, { type: "denied" }])
      t.mock.timers.tick(60_000)
      assert.equal(relay.calls.length, 1)
      assert.ok(relay.sockets.every(({ closed }) => closed))
    })
  }

  it("treats a missing ticket route as an outage rather than an access denial", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] })
    const relay = await openRelay(t, {
      request: (attempt) => {
        if (attempt === 1) throw Object.assign(new Error("Not found"), { statusCode: 404 })
        return {
          url: "wss://hub.example.test/api/realtime",
          protocol: "replica-canvas.replacement",
          channel:
            "review:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002",
        }
      },
    })
    await waitFor(t, () => relay.frames.length === 2)
    assert.deepEqual(relay.frames, [{ type: "unavailable" }, { type: "unavailable" }])
    t.mock.timers.tick(1000)
    await waitFor(t, () => relay.sockets.length === 1)
    assert.equal(relay.calls.length, 2)
  })

  it("does not subscribe if the authorized scope changes while the socket opens", async (t) => {
    let current = true
    const relay = await openRelay(t, {
      isCurrent: () => Promise.resolve(current),
    })
    await waitFor(t, () => relay.sockets.length === 1)
    current = false
    relay.sockets[0].dispatchEvent(new Event("open"))
    await waitFor(t, () => relay.response.readableEnded)
    assert.equal(relay.sockets[0].closed, true)
    assert.deepEqual(relay.sockets[0].sent, [])
    assert.deepEqual(relay.frames, [{ type: "unavailable" }])
  })

  it("times out an unacknowledged subscription and retries with a new ticket", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] })
    const relay = await openRelay(t)
    await waitFor(t, () => relay.sockets.length === 1 && relay.frames.length === 1)
    relay.sockets[0].dispatchEvent(new Event("open"))
    await waitFor(t, () => relay.sockets[0].sent.length === 1)
    t.mock.timers.tick(10_000)
    await waitFor(t, () => relay.frames.length === 2)
    assert.equal(relay.sockets[0].closed, true)
    assert.deepEqual(relay.frames, [{ type: "unavailable" }, { type: "unavailable" }])
    t.mock.timers.tick(1000)
    await waitFor(t, () => relay.sockets.length === 2)
    assert.equal(relay.calls.length, 2)
  })

  it("does not open a socket for a ticket returned after the scope changes", async (t) => {
    let current = true
    let finishTicket
    const relay = await openRelay(t, {
      isCurrent: () => Promise.resolve(current),
      request: () =>
        new Promise((resolve) => {
          finishTicket = resolve
        }),
    })
    await waitFor(t, () => relay.calls.length === 1 && relay.frames.length === 1)
    current = false
    finishTicket(relay.ticket)
    await waitFor(t, () => relay.response.readableEnded)
    assert.equal(relay.sockets.length, 0)
    assert.deepEqual(relay.frames, [{ type: "unavailable" }])
  })

  it("closes the socket and cancels retries when the local reader disconnects", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
    const relay = await openRelay(t)
    await waitFor(t, () => relay.sockets.length === 1)
    relay.response.destroy()
    await waitFor(t, () => relay.sockets[0].closed)
    relay.sockets[0].dispatchEvent(Object.assign(new Event("close"), { code: 1006 }))
    t.mock.timers.tick(60_000)
    assert.equal(relay.calls.length, 1)
    relay.close()
    relay.close()
  })

  it("protects the real Canvas event route with the local token", async () => {
    await withContext(async (context) => {
      const canvas = await startCanvasServer(context, { send: assert.fail })
      try {
        const url = new URL("/api/hub/events", canvas.url)
        for (const headers of [{}, { "X-Replica-Canvas-Token": "invalid" }]) {
          const response = await fetch(url, { headers })
          assert.equal(response.status, 403)
        }
      } finally {
        await canvas.close()
      }
    })
  })
})
