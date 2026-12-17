import { access, mkdir, readFile, writeFile } from "node:fs/promises"
import { randomBytes, timingSafeEqual } from "node:crypto"
import http from "node:http"
import path from "node:path"

import { AGENT_IDS, LaunchError, defaultSystem, detectAgents, launchAgent } from "./launch.mjs"
import { isHubRunning, progressFile, readProgress, setStepDone } from "./progress.mjs"
import {
  ValidationError,
  defaultRunner,
  readStarters,
  runPrototypeSetup,
  validateSetupRequest,
} from "./create-prototype.mjs"
import { createActions, createHandoffPrompt, createPrototypeKickoff } from "./prompts.mjs"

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
  download = null,
  system = defaultSystem,
  progressPath = progressFile(repoRoot),
  detectors = { "launch-hub": () => isHubRunning() },
  runner = defaultRunner,
  prototypeRecord = path.join(repoRoot, "welcome", ".local", "prototype.json"),
  authorizationToken = randomBytes(32).toString("base64url"),
}) {
  const welcomeRoot = path.join(repoRoot, "welcome")
  // An explicit allowlist: request paths never become filesystem paths.
  const files = new Map([
    ["/", path.join(welcomeRoot, "public", "index.html")],
    ["/styles.css", path.join(welcomeRoot, "public", "styles.css")],
    ["/app.js", path.join(welcomeRoot, "public", "app.js")],
    ["/start.js", path.join(welcomeRoot, "public", "start.js")],
    ["/pixel-grid.js", path.join(welcomeRoot, "public", "pixel-grid.js")],
    ["/brand/icon.svg", path.join(repoRoot, "hub", "public", "icon.svg")],
    [
      "/brand/mark.svg",
      path.join(repoRoot, "hub", "client", "components", "replica-logo", "replica-mark.svg"),
    ],
  ])
  const actions = createActions({ repoRoot, baseBranch, download })
  const actionIds = actions.map(({ id }) => id)
  // The latest prototype setup; a finished one is saved so its handoff survives a restart.
  let job = null

  // A running or failed setup lives in memory. A finished one is read from disk each time,
  // so it disappears when its record or prototype folder is deleted.
  async function currentJob() {
    if (job && job.status !== "finished") return job
    try {
      const finished = JSON.parse(await readFile(prototypeRecord, "utf8"))
      await access(finished.destination)
      return finished
    } catch {
      return null
    }
  }

  async function startSetup(request) {
    job = { status: "running", destination: request.destination, steps: [] }
    const result = await runPrototypeSetup(request, {
      repoRoot,
      run: runner,
      update: (steps) => (job.steps = steps),
    })
    if (!result.ok) {
      job = { ...job, status: "failed", steps: result.steps }
      return
    }
    const kickoff = createPrototypeKickoff({ request, steps: result.steps })
    const finished = {
      ...job,
      status: "finished",
      steps: result.steps,
      kickoff,
      handoff: createHandoffPrompt({ destination: request.destination, kickoff }),
    }
    // Save before reporting finished, so the page sees step 1 done when it next checks.
    await mkdir(path.dirname(prototypeRecord), { recursive: true, mode: 0o700 })
    await writeFile(prototypeRecord, `${JSON.stringify(finished, null, 2)}\n`, { mode: 0o600 })
    await setStepDone(progressPath, "create-prototype", true)
    job = finished
  }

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
          starters: await readStarters(repoRoot),
        })
      }

      if (request.method === "GET" && pathname === "/api/prototype") {
        return send(response, 200, { job: await currentJob() })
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
        if (!isAuthorized(request, authorizationToken)) {
          return send(response, 401, { error: "This Welcome session isn't authorized." })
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

      if (request.method === "POST" && pathname === "/api/prototype") {
        if (job?.status === "running") {
          return send(response, 409, { error: "A prototype is already being set up." })
        }
        const setupRequest = await validateSetupRequest(
          JSON.parse(await readBody(request, MAX_SETUP_BODY)),
          {
            repoRoot,
            home: system.home,
            starters: await readStarters(repoRoot),
            exists: system.exists,
          },
        )
        if (job?.status === "running") {
          return send(response, 409, { error: "A prototype is already being set up." })
        }
        startSetup(setupRequest).catch((error) => {
          console.error(error)
          job = { ...job, status: "failed", error: error.message }
        })
        return send(response, 202, { job })
      }

      if (request.method === "POST" && pathname === "/api/prototype/launch") {
        const { agent } = JSON.parse(await readBody(request))
        const finished = await currentJob()
        if (finished?.status !== "finished" || !AGENT_IDS.includes(agent)) {
          return send(response, 400, { error: "Set up a prototype first, then choose an agent." })
        }
        // VS Code and Copilot CLI open the new folder directly; the Copilot app needs a handoff.
        await launchAgent(
          agent === "copilot-app"
            ? { agent, prompt: finished.handoff, repoRoot }
            : { agent, prompt: finished.kickoff, repoRoot: finished.destination },
          system,
        )
        return send(response, 200, { ok: true })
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
      if (error instanceof ValidationError) {
        return send(response, 400, { error: error.message, field: error.field })
      }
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

function isAuthorized(request, token) {
  const authorization = request.headers.authorization
  if (!authorization?.startsWith("Bearer ")) return false
  const provided = Buffer.from(authorization.slice(7))
  const expected = Buffer.from(token)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

function send(response, status, body) {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  })
  response.end(JSON.stringify(body))
}

// Screenshots travel as base64 inside the setup form, so that request may be larger.
const MAX_SETUP_BODY = 36 * 1024 * 1024

async function readBody(request, limit = 4096) {
  let body = ""
  for await (const chunk of request) {
    body += chunk
    if (body.length > limit) throw new SyntaxError("Request body is too large.")
  }
  return body
}
