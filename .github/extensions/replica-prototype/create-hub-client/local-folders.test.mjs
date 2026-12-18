import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, rm, symlink } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { it } from "node:test"

import { createPrivateStore } from "../private-store/index.mjs"
import { createWindowsTestDirectory } from "../private-store/windows-test-directory.mjs"
import { createHubClient } from "./index.mjs"

const target = { repository: "local/demo" }

async function createWorkspace(t) {
  if (process.platform === "win32") return (await createWindowsTestDirectory(t)).directory
  const workspace = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
  await mkdir(workspace, { recursive: true })
  t.after(() => rm(workspace, { recursive: true, force: true }))
  return workspace
}

async function createPrototype(workspace, checkout) {
  const repositoryPath = path.join(workspace, checkout, ".local/prototypes/demo")
  await mkdir(repositoryPath, { recursive: true })
  execFileSync("git", ["init", "-b", "main", repositoryPath], { stdio: "ignore" })
  return repositoryPath
}

async function startHub(t) {
  let pairings = 0
  const server = createServer(async (request, response) => {
    response.setHeader("X-Replica-Canvas-Version", "1")
    let body = ""
    for await (const chunk of request) body += chunk.toString()
    function json(body, status = 200) {
      response.writeHead(status, { "Content-Type": "application/json" })
      response.end(JSON.stringify(body))
    }
    if (request.url === "/api/canvas/pairings" && request.method === "POST") {
      pairings += 1
      json(
        {
          deviceCode: `device-${pairings}`,
          userCode: `CODE${pairings}`,
          verificationUrl: `http://127.0.0.1:${server.address().port}/canvas/pair/CODE${pairings}`,
        },
        201,
      )
    } else if (request.url === "/api/canvas/pairings/token" && request.method === "POST") {
      json({
        status: "approved",
        accessToken: `secret-for-${JSON.parse(body).device_code}`,
        repository: "local/demo",
        // Keep every approval active through the native Windows ACL checks.
        expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      })
    } else {
      json({ error: "Unexpected request." }, 404)
    }
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return `http://127.0.0.1:${server.address().port}`
}

it("keeps a separate Hub connection for each local prototype folder with the same name", async (t) => {
  const workspace = await createWorkspace(t)
  const options = { origin: await startHub(t), directory: path.join(workspace, "credentials") }
  const first = createHubClient(
    { repositoryPath: await createPrototype(workspace, "first"), target },
    options,
  )
  const second = createHubClient(
    { repositoryPath: await createPrototype(workspace, "second"), target },
    options,
  )
  await first.pair()
  await second.pair()
  assert.equal((await first.poll()).status, "approved")
  const firstKey = await first.connectionKey("local/demo")
  assert.ok(firstKey)
  assert.equal(await second.connectionKey("local/demo"), null)

  assert.equal((await second.poll()).status, "approved")
  assert.ok(await second.connectionKey("local/demo"))
  assert.equal(await first.connectionKey("local/demo"), firstKey)
})

it("asks a local prototype folder to connect again instead of reusing a connection saved under its shared name", async (t) => {
  const workspace = await createWorkspace(t)
  const origin = await startHub(t)
  const directory = path.join(workspace, "credentials")
  // Earlier versions named the file from the Hub origin and local name only.
  const shared = `${createHash("sha256").update(`${origin}\nlocal/demo`).digest("hex")}.json`
  const store = createPrivateStore(directory)
  const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString()
  await store.write(shared, { origin, repository: "local/demo", token: "other-folder", expiresAt })
  await store.write(`${shared}.pairing`, {
    origin,
    repository: "local/demo",
    deviceCode: "other-folder-device",
    userCode: "OTHER",
    verificationUrl: `${origin}/canvas/pair/OTHER`,
    expiresAt,
  })
  const client = createHubClient(
    { repositoryPath: await createPrototype(workspace, "checkout"), target },
    { origin, directory },
  )

  assert.equal(await client.connectionKey("local/demo"), null)
  assert.equal((await client.pair()).userCode, "CODE1")
  assert.equal((await client.poll()).status, "approved")
  assert.ok(await client.connectionKey("local/demo"))
})

it("finds a local prototype's saved Hub connection when its folder is opened through a linked path", async (t) => {
  const workspace = await createWorkspace(t)
  const options = { origin: await startHub(t), directory: path.join(workspace, "credentials") }
  const client = createHubClient(
    { repositoryPath: await createPrototype(workspace, "real"), target },
    options,
  )
  await symlink(path.join(workspace, "real"), path.join(workspace, "linked"), "junction")
  await client.pair()
  assert.equal((await client.poll()).status, "approved")
  const key = await client.connectionKey("local/demo")
  assert.ok(key)
  const linked = createHubClient(
    { repositoryPath: path.join(workspace, "linked/.local/prototypes/demo"), target },
    options,
  )
  assert.equal(await linked.connectionKey("local/demo"), key)
})

it("finds a local prototype's saved Hub connection when its folder path uses different letter case", async (t) => {
  const workspace = await createWorkspace(t)
  const repositoryPath = await createPrototype(workspace, "checkout")
  const renamed = path.join(workspace, "CHECKOUT/.local/prototypes/demo")
  if (!existsSync(renamed)) {
    t.skip("This file system distinguishes letter case.")
    return
  }
  const options = { origin: await startHub(t), directory: path.join(workspace, "credentials") }
  const client = createHubClient({ repositoryPath, target }, options)
  await client.pair()
  assert.equal((await client.poll()).status, "approved")
  const key = await client.connectionKey("local/demo")
  assert.ok(key)
  const renamedClient = createHubClient({ repositoryPath: renamed, target }, options)
  assert.equal(await renamedClient.connectionKey("local/demo"), key)
})
