import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdir, realpath, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { describe, it } from "node:test"

import { withContext } from "../test-support/with-context/index.mjs"
import { discoverPrototypeServers } from "./index.mjs"

describe("discoverPrototypeServers()", () => {
  it("finds a live registration in this checkout on Windows without running lsof", async () => {
    await withContext(async (context) => {
      const root = await realpath(context.repositoryPath)
      const id = randomUUID()
      const marker = "/__replica/preview/v1"
      const app = "/prototype/"
      const requests = []
      const server = createServer((request, response) => {
        requests.push(`${request.method} ${request.url}`)
        if (request.url === marker) {
          response.writeHead(204, { "X-Replica-Preview": id }).end()
        } else if (request.url === app) {
          response.writeHead(200, { "Content-Type": "text/html" }).end("<p>Prototype</p>")
        } else {
          response.writeHead(404).end()
        }
      })
      await once(server.listen(0, "127.0.0.1"), "listening")
      try {
        const url = `http://127.0.0.1:${server.address().port}${app}`
        const commands = []
        function discover() {
          return discoverPrototypeServers(context.repositoryPath, {
            platform: "win32",
            runCommand: async (command) => {
              commands.push(command)
              return { ok: true, stdout: "" }
            },
          })
        }

        await writeRegistration(path.join(root, "other-checkout"), url, id)
        assert.deepEqual((await discover()).servers, [])
        assert.deepEqual(commands, [])
        assert.deepEqual(requests, [])

        const stale = await writeRegistration(root, url)
        assert.deepEqual((await discover()).servers, [])
        assert.deepEqual(requests.splice(0), [`GET ${marker}`])

        await rm(stale)
        await writeRegistration(root, url, id)
        assert.deepEqual(
          (await discover()).servers.map(({ url, pid }) => ({ url, pid })),
          [{ url, pid: process.pid }],
        )
        assert.deepEqual(requests, [`GET ${marker}`, `GET ${app}`])
        assert.deepEqual(commands, [])
      } finally {
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        )
      }
    })
  })

  it("does not probe registrations that lack an unauthenticated literal loopback URL", async () => {
    await withContext(async (context) => {
      for (const url of [
        "http://localhost:5173/",
        "http://127.1:5173/",
        "http://fixture:password@127.0.0.1:5173/",
        "http://unrelated.invalid:5173/",
      ]) {
        await writeRegistration(context.repositoryPath, url)
      }
      const probes = []
      const result = await discoverPrototypeServers(context.repositoryPath, {
        platform: "win32",
        runCommand: async () => ({ ok: true, stdout: "" }),
        fetch: async (url) => {
          probes.push(String(url))
          return new Response(null, { status: 404 })
        },
      })
      assert.deepEqual(result.servers, [])
      assert.deepEqual(probes, [])
    })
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

  it("reports unavailable tools and failed probes without guessing or following redirects", async () => {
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
      assert.deepEqual(result.servers, [])
      assert.equal(result.warnings.length, 3)
      assert.match(result.warnings[0], /Connection refused/)
      assert.match(result.warnings[2], /HTTP 302/)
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

  async function writeRegistration(checkout, url, id = randomUUID()) {
    const directory = path.join(checkout, ".replica", "preview-v1")
    await mkdir(directory, { recursive: true })
    const file = path.join(directory, `${Date.now()}-${id}.json`)
    await writeFile(file, JSON.stringify({ url, pid: process.pid }))
    return file
  }
})
