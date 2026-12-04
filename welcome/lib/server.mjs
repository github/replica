import { readFile } from "node:fs/promises"
import http from "node:http"
import path from "node:path"

import { AGENT_IDS, LaunchError, defaultSystem, detectAgents, launchAgent } from "./launch.mjs"
import { isHubRunning, progressFile, readProgress, setStepDone } from "./progress.mjs"
import { createActions } from "./prompts.mjs"

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
}

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
}

export function createWelcomeServer({
  repoRoot,
  baseBranch = null,
  system = defaultSystem,
  progressPath = progressFile(repoRoot),
  detectors = { "launch-hub": () => isHubRunning() },
}) {
  const welcomeRoot = path.join(repoRoot, "welcome")
  // An explicit allowlist: request paths never become filesystem paths.
  const files = new Map([
    ["/", path.join(welcomeRoot, "public", "index.html")],
    ["/styles.css", path.join(welcomeRoot, "public", "styles.css")],
    ["/app.js", path.join(welcomeRoot, "public", "app.js")],
    ["/pixel-grid.js", path.join(welcomeRoot, "public", "pixel-grid.js")],
    ["/brand/icon.svg", path.join(repoRoot, "hub", "public", "icon.svg")],
    [
      "/brand/mark.svg",
      path.join(repoRoot, "hub", "client", "components", "replica-logo", "replica-mark.svg"),
    ],
  ])
  const actions = createActions({ repoRoot, baseBranch })
  const actionIds = actions.map(({ id }) => id)

  const server = http.createServer(async (request, response) => {
    try {
      const { port } = server.address()
      // Rejecting foreign Host headers blocks DNS rebinding from other sites.
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) {
        return send(response, 403, { error: "This page only answers on its loopback address." })
      }

      const { pathname } = new URL(request.url, `http://${request.headers.host}`)

      if (request.method === "GET" && files.has(pathname)) {
        const file = files.get(pathname)
        const body = await readFile(file)
        response.writeHead(200, {
          ...SECURITY_HEADERS,
          "Content-Type": CONTENT_TYPES[path.extname(file)],
        })
        return response.end(body)
      }

      if (request.method === "GET" && pathname === "/api/state") {
        return send(response, 200, {
          actions,
          agents: await detectAgents(system),
          platform: system.platform,
        })
      }

      if (request.method === "GET" && pathname === "/api/progress") {
        return send(response, 200, { done: await readProgress(progressPath, actionIds, detectors) })
      }

      if (request.method === "POST" && pathname.startsWith("/api/")) {
        // A JSON content type forces a CORS preflight, and the Origin check refuses other sites.
        if (request.headers.origin !== `http://${request.headers.host}`) {
          return send(response, 403, { error: "Requests must come from this page." })
        }
        if (!request.headers["content-type"]?.startsWith("application/json")) {
          return send(response, 415, { error: "Send requests as JSON." })
        }
      }

      if (request.method === "POST" && pathname === "/api/progress") {
        const { actionId, done } = JSON.parse(await readBody(request))
        if (!actionIds.includes(actionId) || typeof done !== "boolean") {
          return send(response, 400, { error: "Choose one of the listed actions." })
        }
        await setStepDone(progressPath, actionId, done)
        return send(response, 200, { done: await readProgress(progressPath, actionIds, detectors) })
      }

      if (request.method === "POST" && pathname === "/api/launch") {
        const { actionId, agent } = JSON.parse(await readBody(request))
        const action = actions.find(({ id }) => id === actionId)
        if (!action || !AGENT_IDS.includes(agent)) {
          return send(response, 400, { error: "Choose one of the listed actions and agents." })
        }
        await launchAgent({ agent, prompt: action.prompt, repoRoot }, system)
        return send(response, 200, { ok: true })
      }

      return send(response, 404, { error: "Not found." })
    } catch (error) {
      if (error instanceof LaunchError) {
        return send(response, 422, { error: error.message, fallbackUrl: error.fallbackUrl })
      }
      if (error instanceof SyntaxError)
        return send(response, 400, { error: "The request body isn't valid JSON." })
      console.error(error)
      return send(response, 500, { error: `Something went wrong: ${error.message}` })
    }
  })

  return server
}

function send(response, status, body) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  })
  response.end(JSON.stringify(body))
}

async function readBody(request) {
  let body = ""
  for await (const chunk of request) {
    body += chunk
    if (body.length > 4096) throw new SyntaxError("Request body is too large.")
  }
  return body
}
