import http from "node:http"
import { spawn } from "node:child_process"
import { afterEach, test } from "node:test"
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"

import { listen } from "../server.mjs"

const servers = []

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(() => resolve()))),
  )
})

test("port retries invoke one listening callback with the port that actually bound", async () => {
  const host = "127.0.0.1"
  const blocker = http.createServer()
  servers.push(blocker)
  await new Promise((resolve) => blocker.listen(0, host, resolve))
  const occupiedPort = blocker.address().port
  const server = http.createServer()
  servers.push(server)
  let listeningCalls = 0

  const actualPort = await new Promise((resolve, reject) => {
    listen(server, occupiedPort, 1, {
      host,
      onError: reject,
      onListening() {
        listeningCalls += 1
        resolve(server.address().port)
      },
    })
  })

  assert.equal(actualPort, occupiedPort + 1)
  assert.equal(listeningCalls, 1)
})

test("no-open prints the private URL needed to authorize the browser session", async () => {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL("../server.mjs", import.meta.url)), "--no-open"],
    {
      env: { ...process.env, PORT: "0", REPLICA_WELCOME_OPEN: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  let output = ""
  let stderr = ""
  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  child.stdout.on("data", (chunk) => (output += chunk))
  child.stderr.on("data", (chunk) => (stderr += chunk))

  const privateUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Server didn't print its URL. ${stderr}`)),
      5000,
    )
    child.once("error", (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.stdout.on("data", () => {
      const match = output.match(
        /Open this private URL in your browser: (http:\/\/127\.0\.0\.1:\d+\/#authorization=[\w-]+)/,
      )
      if (!match) return
      clearTimeout(timeout)
      resolve(match[1])
    })
  })

  try {
    const authorization = new URL(privateUrl).hash.slice(1)
    assert.match(authorization, /^authorization=[\w-]{40,}$/)
    assert.match(output, /Replica Welcome is running at http:\/\/127\.0\.0\.1:\d+/)
  } finally {
    child.kill("SIGTERM")
    if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve))
  }
})
