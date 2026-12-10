import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import type { IncomingMessage, Server, ServerResponse } from "node:http"
import type { DevServer } from "../dev-server/index.mjs"
import type { PrototypeServers } from "../discover-prototype-servers/index.mjs"

import {
  DESCRIPTION_ERROR,
  publicStartupError,
  publicStartupStatus,
  StartupError,
} from "../startup-error/index.mjs"

const SCAN_ERROR =
  process.platform === "win32"
    ? "Could not scan for running servers. Check that netstat and PowerShell are available, then scan again."
    : "Could not scan for running servers. Check that lsof is installed and can inspect this checkout, then scan again."
const CONNECT_ERROR =
  "Could not connect to that server. Make sure it is running, then scan again or choose another server."
const DISCONNECTED_MESSAGE =
  "Prototype server unavailable. Start it again or choose another server."
function savedPreviewMissingMessage(origin: string, scanFailed: boolean) {
  // A failed scan says nothing about whether the preview is still running.
  return scanFailed
    ? `Could not check whether the previous preview at ${origin} is still running. Scan again, or open its address in the canvas.`
    : `The previous preview at ${origin} isn't running in this checkout anymore. Start it again or choose another server.`
}

export type MissingPrototypeServer = Awaited<ReturnType<typeof startMissingPrototypeServer>>
export type MissingPrototypeServerOptions = {
  discover: () => Promise<PrototypeServers>
  connect: (url: string) => Promise<unknown>
  devServer?: DevServer
  startupUnavailableMessage?: string
}

export async function startMissingPrototypeServer({
  discover,
  connect,
  devServer,
  startupUnavailableMessage,
}: MissingPrototypeServerOptions) {
  const token = randomBytes(24).toString("base64url")
  let scan: Promise<PrototypeServers> | undefined
  let prototypeUrl: string | null = null
  let message = ""
  let savedPreviewMissing = false
  function status() {
    return {
      message,
      ...(devServer ? { startup: publicStartupStatus(devServer.status()) } : {}),
    }
  }
  const server = createServer((request, response) => {
    void serve(request, response)
  })
  async function serve(request: IncomingMessage, response: ServerResponse) {
    if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) {
      send(response, 403, "Invalid canvas host.", "text/plain; charset=utf-8")
      return
    }
    let requestUrl
    try {
      requestUrl = new URL(request.url || "/", "http://127.0.0.1")
    } catch {
      send(response, 400, "Invalid canvas request URL.", "text/plain; charset=utf-8")
      return
    }
    if (request.headers["x-replica-canvas-token"] !== token) {
      send(response, 403, "Invalid canvas token.", "text/plain; charset=utf-8")
      return
    }
    if (request.method === "GET" && requestUrl.pathname === "/status") {
      send(response, 200, JSON.stringify({ prototypeUrl, ...status() }), "application/json")
      return
    }
    if (request.method === "POST" && requestUrl.pathname === "/start" && devServer) {
      try {
        const script = requestUrl.searchParams.get("script")
        if (script === null)
          throw new StartupError(
            "Dev scripts changed or are unavailable. Scan again before starting.",
          )
        const url = await devServer.start(script)
        try {
          await connect(url)
        } catch {
          throw new StartupError(CONNECT_ERROR)
        }
        send(response, 200, JSON.stringify({ prototypeUrl }), "application/json")
      } catch (error) {
        send(
          response,
          500,
          JSON.stringify({
            error: publicStartupError(error),
          }),
          "application/json",
        )
      }
      return
    }
    if (
      (request.method === "GET" && requestUrl.pathname === "/servers") ||
      (request.method === "POST" && requestUrl.pathname === "/connect")
    ) {
      let failureMessage = SCAN_ERROR
      try {
        scan ||= Promise.resolve()
          .then(discover)
          .finally(() => {
            scan = undefined
          })
        const result = await scan
        if (request.method === "POST") {
          const selected = result.servers.find(
            (candidate) => candidate.url === requestUrl.searchParams.get("url"),
          )
          if (!selected) {
            send(
              response,
              409,
              JSON.stringify({
                error: "This server is no longer available in this checkout. Scan again.",
              }),
              "application/json",
            )
            return
          }
          failureMessage = CONNECT_ERROR
          await connect(selected.url)
          send(response, 200, JSON.stringify({ prototypeUrl }), "application/json")
          return
        }
        send(
          response,
          200,
          JSON.stringify({
            servers: result.servers.map(({ url, command, pid }) => ({ url, command, pid })),
            warnings: [
              ...(savedPreviewMissing ? [message] : []),
              ...result.warnings.map(publicWarning),
            ],
            ...(devServer
              ? {
                  development: await devServer.describe().catch((error: unknown) => ({
                    scripts: [],
                    message: publicStartupError(error, DESCRIPTION_ERROR),
                  })),
                }
              : startupUnavailableMessage
                ? { development: { scripts: [], message: startupUnavailableMessage } }
                : {}),
          }),
          "application/json",
        )
      } catch {
        send(response, 500, JSON.stringify({ error: failureMessage }), "application/json")
      }
      return
    }
    send(response, 404, "Not found.", "text/plain; charset=utf-8")
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })

  const address = server.address()
  if (!address || typeof address === "string") {
    await closeServer(server)
    throw new Error("Replica prototype server did not receive a loopback port.")
  }

  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    status,
    async request(route: string, method = "GET") {
      const response = await fetch(`${origin}${route}`, {
        method,
        headers: { "X-Replica-Canvas-Token": token },
        redirect: "error",
      })
      if (response.status === 404)
        throw Object.assign(new Error("Dev server startup is unavailable for this checkout."), {
          statusCode: 404,
        })
      const result = (await response.json()) as Record<string, unknown>
      if (!response.ok)
        throw Object.assign(
          new Error(typeof result.error === "string" ? result.error : "The server request failed."),
          { statusCode: response.status },
        )
      return result
    },
    connect(url: string) {
      prototypeUrl = url
      savedPreviewMissing = false
      message = ""
    },
    disconnect() {
      prototypeUrl = null
      savedPreviewMissing = false
      message = DISCONNECTED_MESSAGE
    },
    rejectSavedConnection(origin: string, scanFailed = false) {
      prototypeUrl = null
      savedPreviewMissing = true
      message = savedPreviewMissingMessage(origin, scanFailed)
    },
    close: () => closeServer(server),
  }
}

function publicWarning(warning: unknown) {
  // Discovery warnings can contain fetch errors; keep only the loopback URL and HTTP status.
  const match =
    typeof warning === "string" &&
    /^(http:\/\/(?:127(?:\.\d+){3}|\[::1\]):\d+\/) (?:did not return an HTML page \(HTTP (\d{3})\)\.|could not be checked:[\s\S]*)$/.exec(
      warning,
    )
  if (!match)
    return "A server could not be checked. Make sure it is running and serves HTML, then scan again."
  if (match[2]) return `${match[1]} did not return an HTML page (HTTP ${match[2]}).`
  return `${match[1]} could not be checked. Make sure it is running, then scan again.`
}

function send(response: ServerResponse, status: number, body: string, contentType: string) {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'",
  })
  response.end(body)
}

function closeServer(server: Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
}
