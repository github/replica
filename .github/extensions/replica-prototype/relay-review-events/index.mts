import type { IncomingMessage, ServerResponse } from "node:http"

import type { HubClient, HubStatus } from "../create-hub-client/index.mjs"
import { readHubError } from "../read-hub-error/index.mjs"
import { readHubObject } from "../read-hub-object/index.mjs"

export function relayReviewEvents({
  request,
  response,
  hub,
  status,
  isCurrent,
}: {
  request: IncomingMessage
  response: ServerResponse
  hub: HubClient
  status: Extract<HubStatus, { state: "connected" }>
  isCurrent: () => Promise<boolean>
}) {
  let stopped = false
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let admission: ReturnType<typeof setTimeout> | undefined
  let checking = false
  let backoff = 1000
  let attempt = 0
  response.writeHead(200, {
    "Content-Type": "application/x-ndjson",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  })
  response.flushHeaders()

  function close() {
    if (stopped) return
    stopped = true
    attempt += 1
    clearTimeout(retry)
    clearTimeout(admission)
    clearInterval(scopeCheck)
    request.off("aborted", close)
    response.off("close", close)
    socket?.close()
    response.end()
  }

  function send(type: "ready" | "changed" | "unavailable" | "denied") {
    if (stopped) return
    if (!response.write(`${JSON.stringify({ type })}\n`)) close()
  }

  function unavailable(generation: number) {
    if (stopped || generation !== attempt) return
    attempt += 1
    clearTimeout(retry)
    clearTimeout(admission)
    socket?.close()
    socket = undefined
    send("unavailable")
    retry = setTimeout(() => void connect(), backoff)
    backoff = Math.min(backoff * 2, 15_000)
  }

  function denied() {
    send("denied")
    close()
  }

  async function connect() {
    retry = undefined
    const generation = ++attempt
    try {
      if (!(await isCurrent())) return close()
      if (stopped || generation !== attempt) return
      const ticket = readHubObject(
        await hub.request(
          `/api/canvas/repositories/${String(status.prototype.repositoryId)}/prototypes/${String(status.prototype.id)}/realtime_ticket`,
          {
            method: "POST",
            expectedTarget: status,
            connectionScope: { identity: status.reviewConnectionId },
          },
        ),
      )
      if (stopped || generation !== attempt) return
      if (!(await isCurrent())) return close()
      if (stopped || generation !== attempt) return
      const expected = new URL("/api/realtime", hub.origin)
      expected.protocol = expected.protocol === "https:" ? "wss:" : "ws:"
      if (
        !ticket ||
        typeof ticket.url !== "string" ||
        ticket.url !== expected.href ||
        typeof ticket.protocol !== "string" ||
        !/^replica-canvas\.[A-Za-z0-9._-]{1,512}$/.test(ticket.protocol) ||
        typeof ticket.channel !== "string" ||
        !/^review:[0-9a-f-]{36}:[0-9a-f-]{36}$/.test(ticket.channel)
      )
        throw new Error("Hub returned an invalid realtime ticket.")
      const channel = ticket.channel
      const current = new WebSocket(expected, ["replica-canvas.v1", ticket.protocol])
      socket = current
      admission = setTimeout(() => unavailable(generation), 10_000)
      current.addEventListener("open", () => {
        void isCurrent().then(
          (valid) => {
            if (stopped || generation !== attempt) return
            if (!valid) return close()
            current.send(JSON.stringify({ type: "subscribe", channel }))
          },
          () => unavailable(generation),
        )
      })
      current.addEventListener("message", ({ data }) => {
        if (stopped || generation !== attempt || typeof data !== "string") return
        if (data.length > 16_384) return unavailable(generation)
        let frame: Record<string, unknown> | undefined
        try {
          frame = readHubObject(JSON.parse(data))
        } catch {
          return unavailable(generation)
        }
        if (frame?.type === "error") {
          if (frame.code === "FORBIDDEN") denied()
          else unavailable(generation)
        } else if (frame?.type === "subscribed" && frame.channel === channel) {
          clearTimeout(admission)
          backoff = 1000
          send("ready")
        } else if (
          frame?.type === "event" &&
          frame.channel === channel &&
          readHubObject(frame.event)?.type === "changed" &&
          readHubObject(frame.event)?.payload === null
        ) {
          send("changed")
        }
      })
      current.addEventListener("error", () => unavailable(generation))
      current.addEventListener("close", ({ code }) => {
        if (stopped || generation !== attempt) return
        if (code === 4403) denied()
        else unavailable(generation)
      })
    } catch (cause) {
      if (stopped || generation !== attempt) return
      const error = readHubError(cause)
      if (error.statusCode === 401 || error.statusCode === 403) denied()
      else unavailable(generation)
    }
  }

  const scopeCheck = setInterval(() => {
    if (checking || stopped) return
    checking = true
    void isCurrent()
      .then((valid) => {
        if (!valid) close()
      })
      .catch(() => {
        if (!retry) unavailable(attempt)
      })
      .finally(() => {
        checking = false
      })
  }, 2000)
  request.once("aborted", close)
  response.once("close", close)
  send("unavailable")
  void connect()
  return close
}
