import path from "node:path"
import { after, before, test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

import { defaultSystem } from "../lib/launch.mjs"
import { createWelcomeServer } from "../lib/server.mjs"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const runs = []
const setupRuns = []
const authorizationToken = "test-run-authorization"
const server = createWelcomeServer({
  repoRoot,
  authorizationToken,
  system: { ...defaultSystem, platform: "darwin", run: async (...call) => runs.push(call) },
  runner: async (...call) => setupRuns.push(call),
})
let origin

before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  origin = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

function launch(body, headers = {}) {
  return fetch(`${origin}/api/launch`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Authorization: `Bearer ${authorizationToken}`,
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

test("a launch from this page opens the chosen agent with the action's server-side prompt", async () => {
  runs.length = 0
  const response = await launch({ actionId: "launch-hub", agent: "copilot-app" })

  assert.equal(response.status, 200)
  const [[command, [appLink]]] = runs
  assert.equal(command, "open")
  assert.match(new URL(appLink).searchParams.get("prompt"), /Help me run Replica Hub locally/)
})

test("launches from another site, unknown actions, and foreign hosts are refused without running anything", async () => {
  runs.length = 0
  const crossSite = await launch(
    { actionId: "launch-hub", agent: "copilot-app" },
    { Origin: "https://evil.example" },
  )
  const unknown = await launch({ actionId: "rm -rf /", agent: "copilot-app" })
  const rebound = await new Promise((resolve) => {
    // fetch won't override Host, so use a raw request to simulate DNS rebinding.
    import("node:http").then(({ request }) =>
      request(`${origin}/api/state`, { headers: { Host: "evil.example" } }, resolve).end(),
    )
  })

  assert.deepEqual([crossSite.status, unknown.status, rebound.statusCode], [403, 400, 403])
  assert.equal(runs.length, 0)
})

test("unauthorized requests cannot launch an agent or start setup", async () => {
  runs.length = 0
  setupRuns.length = 0
  const headers = { "Content-Type": "application/json", Origin: origin }
  const [launchResponse, setupResponse] = await Promise.all([
    fetch(`${origin}/api/launch`, {
      method: "POST",
      headers,
      body: JSON.stringify({ actionId: "launch-hub", agent: "copilot-app" }),
    }),
    fetch(`${origin}/api/prototype`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    }),
  ])
  const responses = await Promise.all([launchResponse.json(), setupResponse.json()])
  const stateResponse = await fetch(`${origin}/api/state`)
  const state = await stateResponse.text()

  assert.deepEqual([launchResponse.status, setupResponse.status], [401, 401])
  assert.equal(runs.length + setupRuns.length, 0)
  assert.doesNotMatch(JSON.stringify(responses) + state, new RegExp(authorizationToken))
})
