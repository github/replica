import assert from "node:assert/strict"
import { request } from "node:http"
import { describe, it } from "node:test"

import { StartupError } from "../startup-error/index.mjs"
import { startMissingPrototypeServer } from "./index.mjs"

describe("startMissingPrototypeServer()", () => {
  it("does not serve or redirect the retired setup page", async () => {
    const server = await startMissingPrototypeServer({
      discover: assert.fail,
      connect: assert.fail,
    })
    try {
      await assert.rejects(server.request("/"), { statusCode: 404 })
      server.connect("http://127.0.0.1:12345/")
      await assert.rejects(server.request("/"), { statusCode: 404 })
    } finally {
      await server.close()
    }
  })

  it("rejects malformed unauthenticated request targets without stopping the server", async () => {
    const server = await startMissingPrototypeServer({
      discover: assert.fail,
      connect: assert.fail,
    })
    try {
      for (const path of ["//", "//[", "http://["]) {
        assert.deepEqual(await requestLoopback(server.origin, { path }), {
          status: 400,
          body: "Invalid canvas request URL.",
        })
      }
      assert.deepEqual(await server.request("/status"), { prototypeUrl: null, message: "" })
    } finally {
      await server.close()
    }
  })

  it("rejects an invalid Host or a missing or incorrect action token before doing work", async () => {
    const candidate = { url: "http://[::1]:5173/", command: "node", pid: 123 }
    const calls = []
    const server = await startMissingPrototypeServer({
      discover: async () => {
        calls.push("discover")
        return { servers: [candidate], warnings: [] }
      },
      connect: async () => {
        calls.push("connect")
      },
      devServer: {
        describe: async () => ({ scripts: [], message: "" }),
        status: () => ({ starting: false, output: "", message: "" }),
        start: async () => {
          calls.push("start")
          return candidate.url
        },
      },
    })
    try {
      assert.match(server.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
      for (const [path, method] of [
        ["/servers", "GET"],
        ["/status", "GET"],
        [`/connect?url=${encodeURIComponent(candidate.url)}`, "POST"],
        ["/start?script=revision:dev", "POST"],
      ]) {
        for (const [headers, body] of [
          [{ Host: "other.example" }, "Invalid canvas host."],
          [{}, "Invalid canvas token."],
          [{ "X-Replica-Canvas-Token": "incorrect" }, "Invalid canvas token."],
        ]) {
          assert.deepEqual(
            await requestLoopback(server.origin, { path, method, headers }),
            { status: 403, body },
            `${method} ${path}`,
          )
        }
      }
      assert.deepEqual(calls, [])
    } finally {
      await server.close()
    }
  })

  it("rechecks the selected server before connecting and reports when it disconnects", async () => {
    const candidate = { url: "http://[::1]:5173/", command: "node", pid: 123 }
    const rendererUrl = "http://127.0.0.1:12345/"
    const connected = []
    let available = true
    const server = await startMissingPrototypeServer({
      discover: async () => ({ servers: available ? [candidate] : [], warnings: [] }),
      connect: async (url) => {
        connected.push(url)
        server.connect(rendererUrl)
      },
    })
    function select(url) {
      return server.request(`/connect?url=${encodeURIComponent(url)}`, "POST")
    }
    const unavailable = {
      statusCode: 409,
      message: "This server is no longer available in this checkout. Scan again.",
    }
    try {
      assert.deepEqual(await server.request("/servers"), { servers: [candidate], warnings: [] })
      await assert.rejects(select("http://127.0.0.1:5174/"), unavailable)
      available = false
      await assert.rejects(select(candidate.url), unavailable)
      assert.deepEqual(connected, [])

      available = true
      assert.deepEqual(await select(candidate.url), { prototypeUrl: rendererUrl })
      assert.deepEqual(connected, [candidate.url])
      assert.deepEqual(await server.request("/status"), { prototypeUrl: rendererUrl, message: "" })

      server.disconnect()
      assert.deepEqual(await server.request("/status"), {
        prototypeUrl: null,
        message: "Prototype server unavailable. Start it again or choose another server.",
      })
    } finally {
      await server.close()
    }
    await assert.rejects(fetch(new URL("/status", server.origin)))
  })

  it("starts only the requested script and returns the connected renderer on retry", async () => {
    const script = { id: "revision:serve", invocation: "npm run serve" }
    const development = {
      scripts: [{ id: "revision:dev", invocation: "npm run dev" }, script],
      message: "Starting a script executes repository code.",
    }
    const prototypeUrl = "http://[::1]:5173/"
    const rendererUrl = "http://127.0.0.1:12345/"
    const started = []
    const connected = []
    const server = await startMissingPrototypeServer({
      discover: async () => ({ servers: [], warnings: [] }),
      connect: async (url) => {
        connected.push(url)
        server.connect(rendererUrl)
      },
      devServer: {
        describe: async () => development,
        status: () => ({ starting: false, output: "", message: "" }),
        start: async (id) => {
          started.push(id)
          if (started.length === 1) throw new StartupError("npm run serve exited (code 2).")
          return prototypeUrl
        },
      },
    })
    const route = `/start?script=${encodeURIComponent(script.id)}`
    try {
      assert.deepEqual(await server.request("/servers"), { servers: [], warnings: [], development })
      await assert.rejects(server.request("/start", "POST"), {
        statusCode: 500,
        message: "Dev scripts changed or are unavailable. Scan again before starting.",
      })
      assert.deepEqual(started, [])

      await assert.rejects(server.request(route, "POST"), {
        statusCode: 500,
        message: "npm run serve exited (code 2).",
      })
      assert.deepEqual(connected, [])
      assert.deepEqual(await server.request(route, "POST"), { prototypeUrl: rendererUrl })
      assert.deepEqual(started, [script.id, script.id])
      assert.deepEqual(connected, [prototypeUrl])
    } finally {
      await server.close()
    }
  })

  it("keeps raw exception details out of scan, warning, connect, start, status and description responses", async () => {
    const candidate = { url: "http://[::1]:5173/", command: "node", pid: 123 }
    const rawErrorDetails =
      "secret=DO_NOT_EXPOSE\n    at handler (/private/checkout/server.mjs:63:14)"
    let failScan = true
    const server = await startMissingPrototypeServer({
      discover: async () => {
        if (failScan) throw new Error(`Could not inspect servers: ${rawErrorDetails}`)
        return {
          servers: [{ ...candidate, directory: "/private/checkout" }],
          warnings: [
            "http://[::1]:5174/ did not return an HTML page (HTTP 404).",
            `http://127.0.0.1:5175/ could not be checked: ${rawErrorDetails}`,
            `Unknown warning: ${rawErrorDetails}`,
          ],
        }
      },
      connect: async () => {
        throw new Error(rawErrorDetails)
      },
      devServer: {
        start: async () => {
          throw new Error(rawErrorDetails)
        },
        describe: async () => {
          throw new Error(rawErrorDetails)
        },
        status: () => ({
          starting: false,
          message: rawErrorDetails,
          output: "Intentional script output",
          privateDetails: rawErrorDetails,
        }),
      },
    })
    try {
      await assert.rejects(server.request("/servers"), {
        statusCode: 500,
        message:
          process.platform === "win32"
            ? "Could not scan for running servers. Check that netstat and PowerShell are available, then scan again."
            : "Could not scan for running servers. Check that lsof is installed and can inspect this checkout, then scan again.",
      })

      failScan = false
      assert.deepEqual(await server.request("/servers"), {
        servers: [candidate],
        warnings: [
          "http://[::1]:5174/ did not return an HTML page (HTTP 404).",
          "http://127.0.0.1:5175/ could not be checked. Make sure it is running, then scan again.",
          "A server could not be checked. Make sure it is running and serves HTML, then scan again.",
        ],
        development: {
          scripts: [],
          message: "Could not read dev scripts. Check package.json and start your server manually.",
        },
      })
      await assert.rejects(
        server.request(`/connect?url=${encodeURIComponent(candidate.url)}`, "POST"),
        {
          statusCode: 500,
          message:
            "Could not connect to that server. Make sure it is running, then scan again or choose another server.",
        },
      )
      await assert.rejects(server.request("/start?script=revision:dev", "POST"), {
        statusCode: 500,
        message: "Could not start the dev server. Scan again, then retry or start it manually.",
      })
      assert.deepEqual(await server.request("/status"), {
        prototypeUrl: null,
        message: "",
        startup: {
          starting: false,
          message: "Could not start the dev server. Scan again, then retry or start it manually.",
          output: "Intentional script output",
        },
      })
    } finally {
      await server.close()
    }
  })
})

function requestLoopback(origin, options) {
  return new Promise((resolve, reject) => {
    const outgoing = request(origin, options, (response) => {
      let body = ""
      response.setEncoding("utf8")
      response.on("data", (chunk) => {
        body += chunk
      })
      response.on("error", reject)
      response.on("end", () => resolve({ status: response.statusCode, body }))
    })
    outgoing.on("error", reject)
    outgoing.end()
  })
}
