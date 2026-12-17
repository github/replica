import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { describe, it } from "node:test"

import { withContext } from "../test-support/with-context/index.mjs"
import { discoverPrototypeServers } from "./index.mjs"

const markerPath = "/__replica/preview/v1"
const appPath = "/prototype/"
const windowsSystem = String.raw`C:\Windows`
const windows = {
  platform: "win32",
  runCommand: async () => ({ ok: true, stdout: "" }),
  systemPaths: async () => ({
    systemRoot: windowsSystem,
    system32: path.win32.join(windowsSystem, "System32"),
    netstat: path.win32.join(windowsSystem, "System32", "NETSTAT.EXE"),
    powershell: path.win32.join(windowsSystem, "System32", "powershell.exe"),
    env: {},
  }),
}

async function createCheckout(t) {
  const checkout = await mkdtemp(path.resolve(".replica-preview-test-"))
  t.after(() => rm(checkout, { recursive: true, force: true }))
  return realpath(checkout)
}

async function writeRegistration(checkout, id, fields) {
  const directory = path.join(checkout, ".replica", "preview-v1")
  await mkdir(directory, { recursive: true })
  const file = path.join(directory, `${Date.now()}-${id}.json`)
  await writeFile(file, JSON.stringify({ directory: checkout, pid: process.pid, ...fields }))
  return file
}

async function serveLoopback(t, respond) {
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    respond(request, response)
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { origin: `http://127.0.0.1:${server.address().port}`, requests }
}

describe("discoverPrototypeServers()", () => {
  it("on Windows lists a registered HTML preview at its base path until another instance takes its port", async (t) => {
    const checkout = await createCheckout(t)
    const repositoryPath = `${checkout}${path.sep}.`
    const id = randomUUID()
    let liveId = id
    const { origin, requests } = await serveLoopback(t, (request, response) => {
      if (request.method === "GET" && request.url === markerPath) {
        response.writeHead(204, { "X-Replica-Preview": liveId }).end()
      } else if (request.url === appPath) {
        response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>")
      } else {
        response.writeHead(404).end()
      }
    })
    const runCommand = t.mock.fn(windows.runCommand)
    const options = { ...windows, runCommand }
    assert.deepEqual((await discoverPrototypeServers(repositoryPath, options)).servers, [])
    assert.deepEqual(requests, [])

    const url = `${origin}${appPath}`
    await writeRegistration(checkout, id, { url })
    const result = await discoverPrototypeServers(repositoryPath, options)
    assert.deepEqual(
      result.servers.map((server) => server.url),
      [url],
    )
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(requests, [markerPath, appPath])

    liveId = randomUUID()
    requests.length = 0
    assert.deepEqual((await discoverPrototypeServers(repositoryPath, options)).servers, [])
    assert.deepEqual(requests, [markerPath])
    assert.ok(
      runCommand.mock.calls.every(({ arguments: [command] }) => /\\netstat\.exe$/i.test(command)),
    )
  })

  it("on Windows rejects redirects at either endpoint and a successful non-HTML page", async (t) => {
    const checkout = await createCheckout(t)
    const id = randomUUID()
    let mode
    const { origin, requests } = await serveLoopback(t, (request, response) => {
      if (request.url === markerPath && mode === "redirected marker") {
        response.writeHead(302, { Location: "/other-marker", "X-Replica-Preview": id }).end()
      } else if (request.url === markerPath || request.url === "/other-marker") {
        response.writeHead(204, { "X-Replica-Preview": id }).end()
      } else if (request.url === appPath && mode === "redirected app") {
        response.writeHead(302, { Location: "/other-app", "Content-Type": "text/html" }).end()
      } else if (request.url === appPath) {
        response.writeHead(200, { "Content-Type": "application/json" }).end("{}")
      } else {
        response.writeHead(200, { "Content-Type": "text/html" }).end("<html></html>")
      }
    })
    await writeRegistration(checkout, id, { url: `${origin}${appPath}` })

    for (const [name, expectedRequests] of [
      ["redirected marker", [markerPath]],
      ["redirected app", [markerPath, appPath]],
      ["non-HTML app", [markerPath, appPath]],
    ]) {
      await t.test(name, async () => {
        mode = name
        requests.length = 0
        const result = await discoverPrototypeServers(checkout, windows)
        assert.deepEqual(result.servers, [])
        assert.deepEqual(requests, expectedRequests)
        if (name === "non-HTML app")
          assert.deepEqual(result.warnings, [
            `${origin}${appPath} did not return an HTML page (HTTP 200).`,
          ])
      })
    }
  })

  it("on Windows probes an eligible registration without probing copied or unsafe records", async (t) => {
    const checkout = await createCheckout(t)
    const id = randomUUID()
    const url = "http://127.0.0.1:5173/"
    const valid = await writeRegistration(checkout, id, { url })
    const otherCheckout = path.join(checkout, "other")
    const copied = await writeRegistration(otherCheckout, randomUUID(), {
      url: "http://127.0.0.1:5174/",
    })
    await copyFile(copied, path.join(path.dirname(valid), path.basename(copied)))
    for (const fields of [
      { url: "http://192.0.2.1:5175/" },
      { url: "http://user@127.0.0.1:5176/" },
      { url: "http://127.0.0.1:5177/", pid: null },
      { url: "http://localhost:5178/" },
    ]) {
      await writeRegistration(checkout, randomUUID(), fields)
    }
    await writeRegistration(checkout, "not-a-uuid", { url: "http://127.0.0.1:5179/" })

    const marker = new URL(markerPath, url).href
    const probes = []
    const { servers } = await discoverPrototypeServers(checkout, {
      ...windows,
      fetch: async (target) => {
        probes.push(String(target))
        return String(target) === marker
          ? new Response(null, { status: 204, headers: { "X-Replica-Preview": id } })
          : new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
      },
    })
    assert.deepEqual(
      servers.map((server) => server.url),
      [url],
    )
    assert.deepEqual(probes, [marker, url])
  })

  it("on Unix keeps the registered base path without dropping a different preview on the same port", async (t) => {
    const checkout = await createCheckout(t)
    const id = randomUUID()
    const pid = process.pid + 1
    const registeredUrl = `http://[::1]:5173${appPath}`
    const wildcardUrl = "http://127.0.0.1:5173/"
    await writeRegistration(checkout, id, { url: registeredUrl, pid })

    for (const [name, ipv4Marker, expected] of [
      ["matching marker", id, [registeredUrl]],
      ["different marker", randomUUID(), [registeredUrl, wildcardUrl]],
    ]) {
      await t.test(name, async () => {
        const { servers } = await discoverPrototypeServers(checkout, {
          platform: "linux",
          runCommand: async (_command, args) => ({
            ok: true,
            stdout: args.includes("-iTCP")
              ? `p${pid}\ncnode\nn*:5173\n`
              : `p${pid}\nfcwd\nn${checkout}\n`,
          }),
          fetch: async (target) => {
            const url = new URL(target)
            if (url.pathname === markerPath)
              return new Response(null, {
                status: 204,
                headers: { "X-Replica-Preview": url.hostname === "[::1]" ? id : ipv4Marker },
              })
            return new Response("<html></html>", { headers: { "Content-Type": "text/html" } })
          },
        })
        assert.deepEqual(servers.map(({ url }) => url).sort(), expected.sort())
      })
    }
  })

  it("matches exact checkout directories and descendants, not sibling worktrees or canvas providers", async () => {
    await withContext(async (context) => {
      const root = await realpath(context.repositoryPath)
      const probed = []
      const result = await discoverPrototypeServers(root, {
        platform: "linux",
        runCommand: async (command, args, cwd) => {
          assert.equal(command, "lsof")
          assert.equal(cwd, root)
          if (args.includes("-iTCP"))
            return {
              ok: true,
              stdout: `p101\ncnode\nn[::1]:5173\np102\ncnode\nn*:5174\nn*:5174\np103\ncnode\nn127.0.0.1:5175\np104\ncnode\nn127.0.0.1:5176\np105\nccopilot\nn127.0.0.1:5177\np${process.pid}\ncnode\nn127.0.0.1:5178\np106\ncnode\nn192.168.1.10:5179\n`,
            }
          assert.equal(args[args.indexOf("-p") + 1], "101,102,103,104,106")
          return {
            ok: true,
            stdout: `p101\nfcwd\nn${root}\np102\nfcwd\nn${root}/template\np103\nfcwd\nn${root}-other\np104\nfcwd\nn${root}/../sibling\np106\nfcwd\nn${root}\n`,
          }
        },
        fetch: async (url, options) => {
          assert.equal(options.redirect, "manual")
          assert.ok(options.signal instanceof AbortSignal)
          probed.push(url)
          return new Response("<html></html>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          })
        },
      })
      assert.deepEqual(probed.sort(), ["http://127.0.0.1:5174/", "http://[::1]:5173/"].sort())
      assert.equal(result.servers.length, 2)
      assert.deepEqual(result.warnings, [])
    })
  })

  it("reports unavailable tools and skips unregistered listeners that do not serve a page", async () => {
    await withContext(async (context) => {
      await assert.rejects(
        discoverPrototypeServers(context.repositoryPath, {
          platform: "linux",
          runCommand: async () => ({ ok: false, error: "lsof is not installed." }),
        }),
        /lsof is not installed/,
      )
      const root = await realpath(context.repositoryPath)
      const result = await discoverPrototypeServers(root, {
        platform: "linux",
        runCommand: async (_command, args) => ({
          ok: true,
          stdout: args.includes("-iTCP")
            ? "p101\ncnode\nn*:5000\nn*:5001\nn*:5002\n"
            : `p101\nfcwd\nn${root}\n`,
        }),
        fetch: async (url) => {
          if (url.includes(":5000")) throw new Error("Connection refused")
          if (url.includes(":5001"))
            return new Response("{}", { headers: { "Content-Type": "application/json" } })
          return new Response(null, {
            status: 302,
            headers: { Location: "https://unrelated.example/" },
          })
        },
      })
      // Helper servers in the checkout aren't prototypes, so they add no scan warnings.
      assert.deepEqual(result, { servers: [], warnings: [] })
    })
  })

  it("treats no matches and vanished processes as empty results without hiding lsof errors", async () => {
    await withContext(async (context) => {
      const noMatches = { ok: false, exitCode: 1, stdout: "", stderr: "", error: "Command failed" }
      assert.deepEqual(
        await discoverPrototypeServers(context.repositoryPath, {
          platform: "linux",
          runCommand: async () => noMatches,
        }),
        { servers: [], warnings: [] },
      )
      assert.deepEqual(
        await discoverPrototypeServers(context.repositoryPath, {
          platform: "linux",
          runCommand: async (_command, args) =>
            args.includes("-iTCP") ? { ok: true, stdout: "p101\ncnode\nn*:5173\n" } : noMatches,
        }),
        { servers: [], warnings: [] },
      )
      await assert.rejects(
        discoverPrototypeServers(context.repositoryPath, {
          platform: "linux",
          runCommand: async () => ({
            ...noMatches,
            stderr: "permission denied",
            error: "permission denied",
          }),
        }),
        /Could not inspect running servers: permission denied/,
      )
    })
  })

  it("keeps usable output when one of the selected processes has disappeared", async () => {
    await withContext(async (context) => {
      const root = await realpath(context.repositoryPath)
      const result = await discoverPrototypeServers(root, {
        platform: "linux",
        runCommand: async (_command, args) =>
          args.includes("-iTCP")
            ? { ok: true, stdout: "p101\ncnode\nn*:5173\np102\ncnode\nn*:5174\n" }
            : { ok: false, exitCode: 1, stdout: `p101\nfcwd\nn${root}\n`, stderr: "" },
        fetch: async () => new Response("", { headers: { "Content-Type": "text/html" } }),
      })
      assert.deepEqual(
        result.servers.map((server) => server.url),
        ["http://127.0.0.1:5173/"],
      )
      assert.deepEqual(result.warnings, [])
    })
  })
})
