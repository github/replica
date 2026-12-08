import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { it } from "node:test"

import { createWindowsTestDirectory } from "../private-store/windows-test-directory.mjs"
import { createHubClient } from "./index.mjs"

const refreshToken = `rr_${"r".repeat(43)}`

async function fixture(t) {
  let workspace
  if (process.platform === "win32") workspace = (await createWindowsTestDirectory(t)).directory
  else {
    workspace = path.join(process.cwd(), "storage/replica-extension-tests", randomUUID())
    await mkdir(workspace, { recursive: true })
    t.after(() => rm(workspace, { recursive: true, force: true }))
  }
  execFileSync("git", ["init", "-b", "prototype/new", workspace], { stdio: "ignore" })
  execFileSync("git", [
    "-C",
    workspace,
    "remote",
    "add",
    "origin",
    "git@github.com:team/prototype.git",
  ])
  const state = { pairs: 0, polls: 0, renewals: 0, revoked: 0, poll: null }
  const server = createServer(async (request, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    const body = text ? JSON.parse(text) : {}
    function json(value, status = 200) {
      response.writeHead(status, {
        "Content-Type": "application/json",
        "X-Replica-Canvas-Version": "1",
      })
      response.end(JSON.stringify(value))
    }
    if (request.url === "/api/canvas/pairings") {
      state.pairs++
      const code = `CODE${state.pairs}`
      return json({
        deviceCode: `device-${state.pairs}`,
        userCode: code,
        refreshToken,
        verificationUrl: `http://127.0.0.1:${server.address().port}/canvas/pair/${code}`,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })
    }
    if (request.url === "/api/canvas/pairings/token") {
      state.polls++
      const result = state.poll ? await state.poll(body) : { status: "pending" }
      return json(result)
    }
    if (request.url === "/api/canvas/connection/renewal") {
      assert.equal(body.refresh_token, refreshToken)
      if (request.method === "DELETE") {
        state.revoked++
        return json({})
      }
      state.renewals++
      if (state.renew) return json(state.renew())
      return json({ error: "Unexpected renewal." }, 401)
    }
    return json({ error: "Unexpected request." }, 404)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const directory = path.join(workspace, "credentials")
  const file = path.join(
    directory,
    `${createHash("sha256").update(`${origin}\nteam/prototype`).digest("hex")}.json`,
  )
  return {
    state,
    file,
    client: () => createHubClient({ repositoryPath: workspace }, { origin, directory }),
  }
}

async function exists(file) {
  return access(file).then(
    () => true,
    () => false,
  )
}

it("abandons a pending approval so reopening cannot resume or recover it", async (t) => {
  const { state, client, file } = await fixture(t)
  const first = await client().pair()
  assert.equal((await client().status()).state, "pairing")
  await client().cancelPairing("OTHER")
  assert.equal((await client().status()).state, "pairing", "another approval stays pending")
  await client().cancelPairing(first.userCode)
  state.poll = () => ({ status: "expired" })
  const reopened = client()
  const status = await reopened.status()
  assert.equal(status.state, "disconnected")
  assert.equal(status.pairing, undefined)
  await assert.rejects(reopened.poll(), /No pairing is in progress/)
  assert.equal(state.polls, 0)
  assert.equal(state.renewals, 0, "the abandoned refresh token is not used for recovery")
  assert.equal(await exists(file), false)
  const next = await reopened.pair()
  assert.notEqual(next.userCode, first.userCode)
  assert.equal(state.pairs, 2)
})

it("removes a connection that an in-flight poll saved from the cancelled approval", async (t) => {
  const { state, client, file } = await fixture(t)
  const { userCode } = await client().pair()
  let release
  let received
  const requested = new Promise((resolve) => (received = resolve))
  state.poll = () => {
    received()
    return new Promise((resolve) => (release = resolve))
  }
  const poll = client().poll()
  await requested
  const cancelled = client().cancelPairing(userCode)
  release({
    status: "approved",
    accessToken: "access",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    connectionId: 1,
    repository: "team/prototype",
  })
  assert.deepEqual(await poll, { status: "approved" })
  await cancelled
  assert.equal(state.revoked, 1)
  assert.equal(await exists(file), false)
  assert.equal((await client().status()).state, "disconnected")
})

it("removes the cancelled approval's connection when its pending record outlived the approval", async (t) => {
  const { state, client, file } = await fixture(t)
  const { userCode } = await client().pair()
  const pending = `${file}.pairing`
  const saved = await readFile(pending)
  state.poll = () => ({
    status: "approved",
    accessToken: "access",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    connectionId: 1,
    repository: "team/prototype",
  })
  assert.deepEqual(await client().poll(), { status: "approved" })
  // Restores the state a poll leaves when it saves the connection but cannot remove the record.
  await writeFile(pending, saved, { mode: 0o600 })
  await client().cancelPairing(userCode)
  assert.equal(state.revoked, 1)
  assert.equal(await exists(file), false)
  assert.equal(await exists(pending), false)
  assert.equal((await client().status()).state, "disconnected")
})

it("keeps a connection that a different approval created", async (t) => {
  const { state, client, file } = await fixture(t)
  await client().pair()
  state.poll = () => ({
    status: "approved",
    accessToken: "access",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    connectionId: 1,
    repository: "team/prototype",
  })
  assert.deepEqual(await client().poll(), { status: "approved" })
  await client().cancelPairing("STALE")
  assert.equal(state.revoked, 0)
  assert.equal(await exists(file), true)
})

it("still removes a cancelled approval's connection after its token renews", async (t) => {
  const { state, client, file } = await fixture(t)
  const { userCode } = await client().pair()
  state.poll = () => ({
    status: "approved",
    accessToken: "access",
    expiresAt: new Date(Date.now() - 1_000).toISOString(),
    connectionId: 1,
    repository: "team/prototype",
  })
  assert.deepEqual(await client().poll(), { status: "approved" })
  let renewing
  const renewal = new Promise((resolve) => (renewing = resolve))
  state.renew = () => {
    renewing()
    return {
      accessToken: "renewed",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      connectionId: 1,
      repository: "team/prototype",
    }
  }
  await client().status()
  // Status renews in the background while holding the credential lock, so cancelling after the
  // renewal request arrives runs against the renewed credential.
  await renewal
  assert.equal(state.renewals, 1)
  await client().cancelPairing(userCode)
  assert.equal(state.revoked, 1)
  assert.equal(await exists(file), false)
})
