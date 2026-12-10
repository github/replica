import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import os from "node:os"
import path from "node:path"
import { it } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { pathToFileURL } from "node:url"

import { containmentUnavailable, launchInWindowsJob } from "../windows-job/index.mjs"
import { createDevServerManager } from "./index.mjs"

// Stands in for react-router dev: the server is a grandchild of the package manager and listens
// on both IPv4 and IPv6 loopback.
const fakeRouter = `
const { spawn } = require("node:child_process")
const { writeFileSync } = require("node:fs")
const path = require("node:path")
const mode = process.argv.includes("fail") ? "fail" : "dev"
const listen = mode === "dev"
  ? "require('node:http').createServer((q, s) => s.writeHead(200, { 'Content-Type': 'text/html' }).end('<html></html>')).listen(0, function () { require('node:fs').writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, port: this.address().port })) })"
  : "require('node:fs').writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid })); setInterval(() => {}, 1000)"
const grandchild = spawn(process.execPath, ["-e", listen, path.join(process.cwd(), "server.json")], { stdio: "inherit" })
writeFileSync(path.join(process.cwd(), "router.json"), JSON.stringify({ pid: process.pid }))
// Script output must not be read as helper control messages.
console.log("@pids 1 4:System")
console.log("@unavailable")
console.log("@started 1")
if (mode === "fail") setTimeout(() => process.exit(3), 1000)
else setInterval(() => {}, 1000)
`

async function createCheckout(t, command) {
  const checkout = await realpath(await mkdtemp(path.join(os.tmpdir(), "replica windows start-")))
  t.after(() => rm(checkout, { recursive: true, force: true, maxRetries: 5 }))
  await mkdir(path.join(checkout, "node_modules", ".bin"), { recursive: true })
  await mkdir(path.join(checkout, "node_modules", "fake-router"))
  await writeFile(path.join(checkout, "node_modules", "fake-router", "cli.cjs"), fakeRouter)
  await writeFile(
    path.join(checkout, "node_modules", ".bin", "react-router.cmd"),
    '@node "%~dp0\\..\\fake-router\\cli.cjs" %*\r\n',
  )
  await writeFile(
    path.join(checkout, "package.json"),
    JSON.stringify({ scripts: { dev: command } }),
  )
  return checkout
}

// Bounds a wait so a regression fails with a clear message instead of hanging the suite.
function within(promise, message, timeout = 30_000) {
  return Promise.race([
    promise,
    delay(timeout, undefined, { ref: false }).then(() => assert.fail(message)),
  ])
}

async function waitForFile(file) {
  const deadline = Date.now() + 30_000
  while ((await readFile(file).catch(() => undefined)) === undefined) {
    if (Date.now() > deadline) assert.fail(`${path.basename(file)} was not written`)
    await delay(20)
  }
}

async function readPids(checkout) {
  const pids = []
  for (const name of ["router.json", "server.json"]) {
    const value = await readFile(path.join(checkout, name), "utf8").catch(() => "")
    if (value) pids.push(JSON.parse(value).pid)
  }
  return pids
}

function running(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitUntilStopped(pids, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline && pids.some(running)) await delay(50)
  assert.deepEqual(pids.filter(running), [])
}

function createManager() {
  return createDevServerManager({ store: { lock: (_key, callback) => callback() } })
}

it(
  "starts react-router dev in a private Windows job and stops its process tree",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    const unrelatedRequests = []
    const unrelated = createServer((request, response) => {
      unrelatedRequests.push(request.url)
      response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>")
    })
    unrelated.listen(0, "127.0.0.1")
    await once(unrelated, "listening")
    t.after(() => new Promise((resolve) => unrelated.close(resolve)))

    const manager = createManager()
    t.after(() => manager.close())
    const server = await manager.acquire(checkout)
    const { scripts } = await server.describe()
    assert.deepEqual(
      scripts.map(({ invocation }) => invocation),
      ["npm run dev"],
    )

    const url = await server.start(scripts[0].id)
    const started = JSON.parse(await readFile(path.join(checkout, "server.json"), "utf8"))
    assert.equal(url, `http://127.0.0.1:${started.port}/`)
    assert.deepEqual(unrelatedRequests, [])
    assert.match((await server.status()).output, /@pids 1 4:System/)

    const pids = await readPids(checkout)
    assert.equal(pids.length, 2)
    await manager.close()
    await waitUntilStopped(pids)
  },
)

it(
  "stops the Windows job when its script exits before serving",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev fail")
    const manager = createManager()
    t.after(() => manager.close())
    const server = await manager.acquire(checkout)
    const { scripts } = await server.describe()
    await assert.rejects(server.start(scripts[0].id), /npm run dev exited \(code 3\)/)
    // The router has exited; its server is still running until the job ends.
    const pids = await readPids(checkout)
    assert.equal(pids.length, 2)
    await waitUntilStopped(pids)
  },
)

it(
  "stops the Windows job when its last panel closes during helper startup",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    // The real helper waits at this gate before it creates its job or starts the script, so the
    // panel closes in a known startup phase.
    const gate = path.join(checkout, "gate")
    const quoted = `'${gate.replaceAll("'", "''")}'`
    let child
    const manager = createDevServerManager({
      store: { lock: (_key, callback) => callback() },
      launch(command, args, options) {
        const helper = Buffer.from(args.at(-1), "base64").toString("utf16le")
        const gated = [
          `[IO.File]::WriteAllText(${quoted} + '.waiting', '')`,
          `while (-not [IO.File]::Exists(${quoted})) { Start-Sleep -Milliseconds 20 }`,
          `[IO.File]::WriteAllText(${quoted} + '.passed', '')`,
          helper,
        ].join("\n")
        child = spawn(
          command,
          [...args.slice(0, -1), Buffer.from(gated, "utf16le").toString("base64")],
          options,
        )
        return child
      },
    })
    t.after(() => manager.close())
    const server = await manager.acquire(checkout)
    const { scripts } = await server.describe()
    const started = server.start(scripts[0].id)
    started.catch(() => {})
    await Promise.race([
      waitForFile(`${gate}.waiting`),
      started.then(
        () => assert.fail("start() resolved before the helper reached its gate"),
        (error) =>
          assert.fail(`start() failed before the helper reached its gate: ${error.message}`),
      ),
    ])
    // Release kills the helper synchronously, before the gate opens. Without that, the graceful
    // stop would leave the helper alive long enough to pass the gate.
    const releasing = server.release()
    await writeFile(gate, "")
    await within(releasing, "Releasing the panel did not finish")
    await within(
      assert.rejects(started, /The prototype panel was closed/),
      "start() did not settle after the panel closed",
    )
    if (child.exitCode === null && child.signalCode === null)
      await within(once(child, "exit"), "The helper did not exit after the panel closed")
    assert.equal(child.signalCode, "SIGTERM")
    await assert.rejects(readFile(`${gate}.passed`), { code: "ENOENT" })
    assert.deepEqual(await readPids(checkout), [])
  },
)

it(
  "stops the Windows job when its owner terminates",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    const manager = createManager()
    t.after(() => manager.close())
    const server = await manager.acquire(checkout)
    const { scripts } = await server.describe()
    await server.start(scripts[0].id)
    const pids = await readPids(checkout)
    assert.equal(pids.length, 2)
    manager.terminate()
    await waitUntilStopped(pids)
  },
)

it(
  "stops the Windows job promptly when its control pipe closes",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    const job = await launchInWindowsJob(checkout, "npm run dev")
    t.after(() => job.child.kill())
    await job.ready
    let pids = []
    for (let attempt = 0; attempt < 100 && pids.length < 2; attempt += 1) {
      await delay(100)
      pids = await readPids(checkout)
    }
    const members = [...(await job.processes()).keys()]
    assert.ok(pids.every((pid) => members.includes(pid)))

    job.child.stdin.destroy()
    await waitUntilStopped([job.child.pid, ...members], 1500)
  },
)

it(
  "stops the Windows job when its owning process is killed",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    const manager = pathToFileURL(path.join(import.meta.dirname, "index.mjs")).href
    const owner = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { createDevServerManager } = await import(${JSON.stringify(manager)})
const server = await createDevServerManager({ store: { lock: (_key, callback) => callback() } }).acquire(process.argv[1])
const { scripts } = await server.describe()
console.log(await server.start(scripts[0].id))
setInterval(() => {}, 1000)`,
        checkout,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    )
    t.after(() => owner.kill())
    const [url] = await Promise.race([
      once(owner.stdout, "data"),
      once(owner, "exit").then(() => assert.fail("The owner exited before startup.")),
    ])
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:\d+\//)
    const pids = await readPids(checkout)
    assert.equal(pids.length, 2)

    // TerminateProcess gives the owner no chance to run cleanup.
    owner.kill()
    await waitUntilStopped(pids, 1500)
  },
)

it(
  "reports a policy-blocked Windows helper without starting the script",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createCheckout(t, "react-router dev")
    // Constrained Language mode blocks Add-Type, as AppLocker and WDAC policies do.
    function launch(command, args, options) {
      const script = Buffer.from(args.at(-1), "base64").toString("utf16le")
      const locked = `$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n${script}`
      return spawn(
        command,
        [...args.slice(0, -1), Buffer.from(locked, "utf16le").toString("base64")],
        options,
      )
    }
    const job = await launchInWindowsJob(checkout, "npm run dev", { launch })
    t.after(() => job.child.kill())
    await assert.rejects(job.ready, { message: containmentUnavailable })
    assert.deepEqual(await readPids(checkout), [])
  },
)
