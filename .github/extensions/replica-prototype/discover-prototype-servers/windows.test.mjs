import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { copyFile, link, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import os from "node:os"
import path from "node:path"
import { createInterface } from "node:readline"
import { it } from "node:test"

import { replicaPreviewRegistration } from "../../../../starters/shared/scripts/register-preview-server.mts"
import { runCommand } from "../run-command/index.mjs"
import { discoverPrototypeServers } from "./index.mjs"

const fixtureServer = `
import { createServer } from "node:http"
const html = process.argv[2] !== "helper"
const server = createServer((request, response) => {
  process.stdout.write("request\\n")
  response
    .writeHead(200, { "Content-Type": html ? "text/html" : "application/json" })
    .end(html ? "<html></html>" : "{}")
})
server.listen(0, "127.0.0.1", () => process.stdout.write(\`port \${server.address().port}\\n\`))
`

async function startFixture(t, script, args) {
  const child = spawn(process.execPath, [script, ...args], { stdio: ["ignore", "pipe", "inherit"] })
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = once(child, "exit")
    child.kill()
    await exited
  })
  const lines = createInterface({ input: child.stdout })
  const fixture = { pid: child.pid, port: 0, requests: 0 }
  await new Promise((resolve, reject) => {
    child.once("exit", () => reject(new Error(`${script} exited before listening.`)))
    lines.on("line", (line) => {
      if (line === "request") fixture.requests += 1
      const port = /^port (\d+)$/.exec(line)?.[1]
      if (port) {
        fixture.port = Number(port)
        resolve()
      }
    })
  })
  return fixture
}

async function createFixtureDirectory(t, prefix) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

it(
  "discovers an unregistered checkout server on native Windows without probing unrelated listeners",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows checkout-")
    const packageDirectory = path.join(checkout, "node_modules", "fake-router", "dist")
    await mkdir(path.join(checkout, "node_modules", ".bin"), { recursive: true })
    await mkdir(packageDirectory, { recursive: true })
    await writeFile(path.join(packageDirectory, "cli.mjs"), fixtureServer)
    await writeFile(path.join(checkout, "helper.mjs"), fixtureServer)
    // npm's Windows shims launch package binaries through node_modules\.bin\..\ paths.
    const shimPath = `${checkout}\\node_modules\\.bin\\\\..\\fake-router\\dist\\cli.mjs`
    const prototype = await startFixture(t, shimPath, ["dev"])
    const helper = await startFixture(t, path.join(checkout, "helper.mjs"), ["helper"])

    // A sibling whose path shares the checkout's prefix is another checkout.
    const sibling = `${checkout}-other`
    await mkdir(sibling)
    t.after(() => rm(sibling, { recursive: true, force: true }))
    await writeFile(path.join(sibling, "server.mjs"), fixtureServer)
    const other = await startFixture(t, path.join(sibling, "server.mjs"), ["dev"])

    const unrelatedRequests = []
    const unrelated = createServer((request, response) => {
      unrelatedRequests.push(request.url)
      response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>")
    })
    unrelated.listen(0, "127.0.0.1")
    await once(unrelated, "listening")
    t.after(() => new Promise((resolve) => unrelated.close(resolve)))

    const result = await discoverPrototypeServers(checkout)
    assert.deepEqual(result, {
      servers: [
        {
          url: `http://127.0.0.1:${prototype.port}/`,
          pid: prototype.pid,
          command: "node",
          directory: checkout,
        },
      ],
      warnings: [],
    })
    assert.equal(prototype.requests, 1)
    assert.equal(helper.requests, 1)
    assert.equal(other.requests, 0)
    assert.deepEqual(unrelatedRequests, [])
  },
)

it(
  "attributes only absolute checkout entry points from Windows command lines",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows attribution-")
    const outside = await createFixtureDirectory(t, "replica windows outside-")
    const inside = path.join(checkout, "server.mjs")
    const preload = path.join(outside, "preload.mjs")
    await writeFile(inside, "")
    await writeFile(preload, "")
    await mkdir(path.join(checkout, "bin"))
    await writeFile(path.join(checkout, "bin", "server.exe"), "")
    const node = "C:\\Program Files\\nodejs\\node.exe"
    const processes = [
      { pid: 11, name: "node.exe", executablePath: node, commandLine: `"node" "${inside}" dev` },
      {
        pid: 12,
        name: "node.exe",
        executablePath: node,
        commandLine: `node -r "${preload}" "${inside}"`,
      },
      {
        pid: 13,
        name: "node.exe",
        executablePath: node,
        commandLine: `node --require "${inside}" "${preload}"`,
      },
      { pid: 14, name: "node.exe", executablePath: node, commandLine: "node server.mjs" },
      { pid: 15, name: "node.exe", executablePath: node, commandLine: "" },
      {
        pid: 16,
        name: "copilot.exe",
        executablePath: path.join(outside, "copilot.exe"),
        commandLine: `"${inside}"`,
      },
      { pid: process.pid, name: "node.exe", executablePath: node, commandLine: `"${inside}"` },
      // Unclassified options and checkout directories are not evidence of an entry script.
      {
        pid: 17,
        name: "node.exe",
        executablePath: node,
        commandLine: `node --unknown "${outside}" "${inside}"`,
      },
      { pid: 18, name: "node.exe", executablePath: node, commandLine: `node --eval=1 "${inside}"` },
      { pid: 19, name: "node.exe", executablePath: node, commandLine: `node "${checkout}"` },
      // An executable inside the checkout is attributed without an entry script.
      {
        pid: 20,
        name: "node.exe",
        executablePath: path.join(checkout, "bin", "server.exe"),
        commandLine: "server",
      },
    ]
    const probed = []
    const commands = []
    async function scan(listeners, reported = processes) {
      return discoverPrototypeServers(checkout, {
        platform: "win32",
        runCommand: async (command, args, cwd) => {
          // System tools resolve to absolute paths and run outside the checkout.
          assert.ok(path.isAbsolute(command))
          assert.ok(!cwd.startsWith(checkout))
          const name = path.basename(command).toLowerCase()
          commands.push(name)
          if (name === "netstat.exe") return { ok: true, stdout: netstat(listeners) }
          assert.equal(name, "powershell.exe")
          const script = Buffer.from(args.at(-1), "base64").toString("utf16le")
          for (const [, , pid] of listeners) {
            const queried = new RegExp(`ProcessId=${pid}\\b`).test(script)
            assert.equal(queried, pid > 4 && pid !== process.pid)
          }
          return { ok: true, stdout: JSON.stringify(reported) }
        },
        fetch: async (url) => {
          probed.push(url)
          return new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
        },
      })
    }

    const result = await scan([
      ...processes.map(({ pid }, index) => ["127.0.0.1", 5100 + index, pid]),
      ["0.0.0.0", 5176, 11],
      ["[::]", 5176, 11],
      ["192.168.1.2", 5177, 11],
      ["0.0.0.0", 5178, 4],
    ])
    assert.deepEqual(
      result.servers.map(({ url, pid }) => `${url} ${pid}`).sort(),
      [
        "http://127.0.0.1:5100/ 11",
        "http://127.0.0.1:5101/ 12",
        "http://127.0.0.1:5176/ 11",
        "http://127.0.0.1:5110/ 20",
      ].sort(),
    )
    assert.deepEqual(probed.sort(), result.servers.map(({ url }) => url).sort())

    // Windows PowerShell 5.1 serializes one-item arrays as objects.
    probed.length = 0
    assert.deepEqual(
      (await scan([["127.0.0.1", 5176, 11]], processes[0])).servers.map(({ url }) => url),
      ["http://127.0.0.1:5176/"],
    )

    // Process inspection is skipped when no loopback listener can belong to a user process.
    commands.length = 0
    assert.deepEqual(
      (
        await scan([
          ["10.0.0.2", 5176, 11],
          ["0.0.0.0", 80, 4],
        ])
      ).servers,
      [],
    )
    assert.deepEqual(commands, ["netstat.exe"])
  },
)

it(
  "reports Windows listener inspection failures",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows failure-")
    const listening = { ok: true, stdout: netstat([["127.0.0.1", 5173, 11]]) }
    for (const [results, error] of [
      [[{ ok: false, error: "netstat is not installed." }], /Could not inspect running servers/],
      [[listening, { ok: false, error: "powershell.exe is not installed." }], /server processes/],
      [[listening, { ok: true, stdout: "not json" }], /server processes/],
      [[listening, { ok: true, stdout: JSON.stringify([{ pid: "11" }]) }], /server processes/],
    ]) {
      await assert.rejects(
        discoverPrototypeServers(checkout, {
          platform: "win32",
          runCommand: async () => results.shift(),
        }),
        error,
      )
    }
  },
)

it(
  "accepts only job members' listeners and registrations in owned Windows scans",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows owned-")
    await writeFile(path.join(checkout, "server.mjs"), fixtureServer)
    const member = await startFixture(t, path.join(checkout, "server.mjs"), ["dev"])
    // Same checkout and command line, but outside the job.
    const outsider = await startFixture(t, path.join(checkout, "server.mjs"), ["dev"])

    // This test process registers a server but is not a job member.
    let registrationRequests = 0
    let handleRegistration
    const registered = createServer((request, response) => {
      registrationRequests += 1
      handleRegistration(request, response, () =>
        response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>"),
      )
    })
    replicaPreviewRegistration().configureServer({
      httpServer: registered,
      config: { root: checkout, base: "/", server: {}, logger: { warn() {} } },
      middlewares: {
        use(handler) {
          handleRegistration = handler
        },
      },
    })
    registered.listen(0, "127.0.0.1")
    await once(registered, "listening")
    t.after(() => new Promise((resolve) => registered.close(resolve)))
    assert.equal((await discoverPrototypeServers(checkout)).servers.length, 3)
    registrationRequests = 0
    member.requests = 0
    outsider.requests = 0

    const result = await discoverPrototypeServers(checkout, {
      ownedProcesses: async () => new Map([[member.pid, "node.exe"]]),
    })
    assert.deepEqual(
      result.servers.map(({ url, pid }) => `${url} ${pid}`),
      [`http://127.0.0.1:${member.port}/ ${member.pid}`],
    )
    assert.equal(member.requests, 1)
    assert.equal(outsider.requests, 0)
    assert.equal(registrationRequests, 0)

    // Missing job evidence fails closed even when a registration is available.
    await assert.rejects(
      discoverPrototypeServers(checkout, {
        ownedProcesses: () => Promise.reject(new Error("job unavailable")),
      }),
      /job unavailable|Could not inspect/,
    )
  },
)

it(
  "matches owned Windows registrations to the exact loopback origins reported for job members",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows owned origins-")
    const registrations = path.join(checkout, ".replica", "preview-v1")
    await mkdir(registrations, { recursive: true })
    const ids = new Map()
    for (const [index, [url, pid]] of [
      ["http://127.0.0.1:5176/", 11],
      // Same member and port, but the OS never reported this address for it.
      ["http://[::1]:5176/", 11],
      ["http://[::1]:5177/", 12],
      // The member's dual-stack listener legitimately serves both loopback addresses.
      ["http://[::1]:5178/", 13],
    ].entries()) {
      const id = `00000000-0000-4000-8000-00000000000${index}`
      ids.set(new URL(url).origin, id)
      await writeFile(
        path.join(registrations, `${1700000000000 + index}-${id}.json`),
        JSON.stringify({ directory: checkout, pid, url }),
      )
    }
    // The dual-stack server answers with its registration on either address.
    ids.set("http://127.0.0.1:5178", ids.get("http://[::1]:5178"))

    const probed = []
    const result = await discoverPrototypeServers(checkout, {
      platform: "win32",
      ownedProcesses: async () =>
        new Map([
          [11, "node.exe"],
          [13, "node.exe"],
        ]),
      runCommand: async (command) => {
        assert.equal(path.basename(command).toLowerCase(), "netstat.exe")
        return {
          ok: true,
          stdout: netstat([
            ["127.0.0.1", 5176, 11],
            ["[::1]", 5177, 12],
            ["0.0.0.0", 5178, 13],
            ["[::]", 5178, 13],
          ]),
        }
      },
      fetch: async (input) => {
        const url = new URL(input)
        probed.push(url.origin)
        if (url.pathname === "/__replica/preview/v1")
          return new Response(null, {
            status: 204,
            headers: { "X-Replica-Preview": ids.get(url.origin) },
          })
        return new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
      },
    })
    assert.deepEqual(result.servers.map(({ url, pid }) => `${url} ${pid}`).sort(), [
      "http://127.0.0.1:5176/ 11",
      "http://[::1]:5178/ 13",
    ])
    assert.deepEqual([...new Set(probed)].sort(), [
      "http://127.0.0.1:5176",
      "http://127.0.0.1:5178",
      "http://[::1]:5178",
    ])
  },
)

it(
  "matches owned HTTPS and default-port registrations and probes each address of a dual-stack listener",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows schemes-")
    const registrations = path.join(checkout, ".replica", "preview-v1")
    await mkdir(registrations, { recursive: true })
    const ids = new Map()
    for (const [index, url] of ["https://127.0.0.1:5180/", "http://127.0.0.1:80/"].entries()) {
      const id = `00000000-0000-4000-8000-00000000001${index}`
      ids.set(new URL(url).origin, id)
      await writeFile(
        path.join(registrations, `${1700000000000 + index}-${id}.json`),
        JSON.stringify({ directory: checkout, pid: 21, url }),
      )
    }
    const listeners = netstat([
      ["127.0.0.1", 5180, 21],
      ["127.0.0.1", 80, 21],
      // Separate IPv4 and IPv6 sockets for one process and port: only IPv6 serves the page.
      ["127.0.0.1", 5181, 21],
      ["[::1]", 5181, 21],
    ])
    const probed = []
    const result = await discoverPrototypeServers(checkout, {
      platform: "win32",
      ownedProcesses: async () => new Map([[21, "node.exe"]]),
      runCommand: async () => ({ ok: true, stdout: listeners }),
      fetch: async (input) => {
        const url = new URL(input)
        probed.push(url.href)
        if (url.pathname === "/__replica/preview/v1")
          return new Response(null, {
            status: 204,
            headers: { "X-Replica-Preview": ids.get(url.origin) },
          })
        if (url.port === "5180" && url.protocol === "http:")
          throw new TypeError("An HTTPS server does not answer plain HTTP.")
        const html = url.port !== "5181" || url.hostname === "[::1]"
        return new Response(html ? "<html></html>" : "{}", {
          headers: { "Content-Type": html ? "text/html" : "application/json" },
        })
      },
    })
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.servers.map(({ url, pid }) => `${url} ${pid}`).sort(), [
      "http://127.0.0.1/ 21",
      "http://[::1]:5181/ 21",
      "https://127.0.0.1:5180/ 21",
    ])
    assert.ok(probed.includes("http://127.0.0.1:5181/"))
  },
)

it(
  "runs trusted system tools under constrained language mode",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await createFixtureDirectory(t, "replica windows trusted-")
    await writeFile(path.join(checkout, "server.mjs"), fixtureServer)
    const prototype = await startFixture(t, path.join(checkout, "server.mjs"), ["dev"])

    // Inert lookalikes that fail if a bare tool name ever resolves through PATH or cwd.
    const decoys = await createFixtureDirectory(t, "replica windows decoys-")
    for (const name of ["netstat.exe", "powershell.exe"]) {
      const decoy = path.join(decoys, name)
      await link(process.execPath, decoy).catch(() => copyFile(process.execPath, decoy))
    }
    const originalPath = process.env.PATH
    process.env.PATH = `${decoys};${originalPath}`
    t.after(() => {
      process.env.PATH = originalPath
    })

    function constrained(command, args, ...rest) {
      if (path.basename(command).toLowerCase() !== "powershell.exe")
        return runCommand(command, args, ...rest)
      const script = Buffer.from(args.at(-1), "base64").toString("utf16le")
      const locked = `$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'\n${script}`
      return runCommand(
        command,
        [...args.slice(0, -1), Buffer.from(locked, "utf16le").toString("base64")],
        ...rest,
      )
    }
    const result = await discoverPrototypeServers(checkout, { runCommand: constrained })
    assert.deepEqual(
      result.servers.map(({ url }) => url),
      [`http://127.0.0.1:${prototype.port}/`],
    )
  },
)

function netstat(listeners) {
  return [
    "",
    "Active Connections",
    "",
    "  Proto  Local Address          Foreign Address        State           PID",
    ...listeners.map(([address, port, pid]) => {
      const remote = address.startsWith("[") ? "[::]:0" : "0.0.0.0:0"
      return `  TCP    ${address}:${port}  ${remote}  LISTENING       ${pid}`
    }),
    "  TCP    127.0.0.1:5173         127.0.0.1:50000        ESTABLISHED     11",
    "  UDP    0.0.0.0:5353           *:*                                    11",
    "",
  ].join("\r\n")
}

it(
  "discovers a running Starter registration at its base path on native Windows",
  { skip: process.platform !== "win32" },
  async (t) => {
    const checkout = await mkdtemp(path.resolve(".replica preview test-"))
    const base = "/prototype/"
    const warnings = []
    let handleRegistration
    const server = createServer((request, response) => {
      handleRegistration(request, response, () => {
        if (request.url === base) {
          response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>")
        } else {
          response.writeHead(404).end()
        }
      })
    })

    async function stop() {
      if (!server.listening) return
      const closed = once(server, "close")
      server.close()
      await closed
    }

    t.after(async () => {
      try {
        await stop()
      } finally {
        await rm(checkout, { recursive: true, force: true })
      }
    })

    replicaPreviewRegistration().configureServer({
      httpServer: server,
      config: {
        root: checkout,
        base,
        server: {},
        logger: { warn: (warning) => warnings.push(warning) },
      },
      middlewares: {
        use(handler) {
          handleRegistration = handler
        },
      },
    })
    server.listen(0, "127.0.0.1")
    await once(server, "listening")

    const result = await discoverPrototypeServers(checkout)
    assert.deepEqual(
      result.servers.map(({ url }) => url),
      [`http://127.0.0.1:${server.address().port}${base}`],
    )
    assert.deepEqual(result.warnings, [])

    await stop()
    assert.deepEqual(await discoverPrototypeServers(checkout), { servers: [], warnings: [] })
    assert.deepEqual(warnings, [])
  },
)
