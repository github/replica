import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createServer } from "node:http"
import path from "node:path"
import { describe, it } from "node:test"

import { withContext } from "../test-support/with-context/index.mjs"
import { startCanvasServer } from "./index.mjs"

describe("Canvas creation HTTP flow", () => {
  it("uses the paired bearer catalog without a preview and exposes catalog failures for retry", async (t) => {
    await withContext(async (initialContext) => {
      execFileSync("git", ["remote", "add", "origin", "https://github.com/github/replica.git"], {
        cwd: initialContext.repositoryPath,
      })
      const calls = []
      const catalog = {
        templates: [
          { id: "default", name: "Default", route: "/" },
          { id: "t".repeat(64), name: "Long identifier", route: "/" },
        ],
      }
      let unavailable = false
      const hub = createServer((request, response) => {
        request.resume()
        response.setHeader("X-Replica-Canvas-Version", "1")
        response.setHeader("Content-Type", "application/json")
        calls.push({
          path: request.url,
          auth: request.headers.authorization,
          method: request.method,
        })
        if (request.url === "/api/canvas/pairings") {
          response.end(
            JSON.stringify({
              deviceCode: "device",
              userCode: "ABCD",
              verificationUrl: `http://${request.headers.host}/canvas/pair/ABCD`,
            }),
          )
        } else if (request.url === "/api/canvas/pairings/token") {
          response.end(
            JSON.stringify({
              status: "approved",
              repository: "github/replica",
              accessToken: "rp_creation_fixture",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            }),
          )
        } else if (request.url.startsWith("/api/canvas/prototype?")) {
          response.end(
            JSON.stringify({
              branch: "prototype",
              registered: false,
              canEdit: true,
              canRegister: true,
              build: {
                commitSha: execFileSync("git", ["rev-parse", "HEAD"], {
                  cwd: initialContext.repositoryPath,
                  encoding: "utf8",
                }).trim(),
              },
            }),
          )
        } else if (request.url === "/api/canvas/templates") {
          response.statusCode = unavailable ? 503 : 200
          response.end(JSON.stringify(unavailable ? { error: "Catalog unavailable" } : catalog))
        } else {
          response.statusCode = 404
          response.end(JSON.stringify({ error: "Unexpected Hub route" }))
        }
      })
      await new Promise((resolve) => hub.listen(0, "127.0.0.1", resolve))
      const messages = []
      const canvas = await startCanvasServer(
        { ...initialContext, normalizedUrl: null },
        { send: async (message) => messages.push(message) },
        {
          hubOptions: {
            origin: `http://127.0.0.1:${hub.address().port}`,
            directory: path.join(initialContext.sessionWorkspacePath, "creation-credentials"),
          },
        },
      )
      try {
        const html = await (await fetch(canvas.url)).text()
        const config = JSON.parse(html.match(/window\.__REPLICA_CANVAS__ = ([^;]+);/)[1])
        assert.equal(config.prototypeUrl, null)
        const endpoint = new URL("/api/prototypes/new", canvas.url)
        assert.equal((await fetch(endpoint)).status, 403)
        const headers = { "X-Replica-Canvas-Token": config.token }
        for (const route of ["/api/publish", "/api/controls/diagnose", "/api/hub/comments"]) {
          const blocked = await fetch(new URL(route, canvas.url), { method: "POST", headers })
          assert.equal(blocked.status, 409, route)
        }
        async function send(route, method = "POST", body = {}) {
          return fetch(new URL(route, canvas.url), {
            method,
            headers,
            body: JSON.stringify(body),
          })
        }
        const abandoned = await send("/api/hub/pair")
        assert.equal(abandoned.status, 201, await abandoned.clone().text())
        const { userCode } = await abandoned.json()
        const cancelled = await send("/api/hub/pair/cancel", "POST", { userCode })
        assert.equal(cancelled.status, 200, await cancelled.clone().text())
        assert.equal((await cancelled.json()).pairing, undefined)
        const paired = await send("/api/hub/pair")
        assert.equal(paired.status, 201, await paired.text())
        const polled = await (await send("/api/hub/poll")).json()
        assert.equal(polled.status, "approved", JSON.stringify(polled))
        const status = await (
          await fetch(new URL("/api/hub/status", canvas.url), { headers })
        ).json()
        assert.equal(status.state, "connected", JSON.stringify(status))
        assert.deepEqual(await (await fetch(endpoint, { headers })).json(), catalog)
        unavailable = true
        const failed = await fetch(endpoint, { headers })
        assert.equal(failed.status, 503)
        assert.match((await failed.json()).error, /Catalog unavailable/)
        unavailable = false
        const posted = await send("/api/prototypes/new", "POST", {
          brief: "Help pet owners book a stay.",
          details: { change: "", audience: "", outcome: "" },
          templateId: "default",
        })
        assert.equal(posted.status, 200, await posted.text())
        assert.equal(messages.length, 1)
        const templateCalls = calls.filter(({ path }) => path === "/api/canvas/templates")
        assert.equal(templateCalls.length, 3)
        assert.ok(templateCalls.every(({ auth }) => auth === "Bearer rp_creation_fixture"))
        assert.ok(
          calls.every(({ path, method }) => path !== "/api/canvas/prototype" || method !== "PATCH"),
        )
        for (const { name, input } of [
          {
            name: "accepts the combined maximum brief and detail lengths",
            input: {
              brief: "b".repeat(12_000),
              details: {
                change: "c".repeat(4_000),
                audience: "a".repeat(4_000),
                outcome: "o".repeat(4_000),
              },
              templateId: "default",
            },
          },
          {
            name: "preserves non-ASCII input larger than the generic body limit",
            input: {
              brief: "日".repeat(6_000),
              details: { change: "", audience: "", outcome: "" },
              templateId: "default",
            },
          },
          {
            name: "preserves maximum UTF-16 input requiring six-byte JSON escapes",
            input: {
              brief: "\ud800".repeat(12_000),
              details: {
                change: "\udfff".repeat(4_000),
                audience: "\udfff".repeat(4_000),
                outcome: "\udfff".repeat(4_000),
              },
              templateId: "t".repeat(64),
            },
          },
        ]) {
          await t.test(name, async () => {
            const count = messages.length
            const result = await send("/api/prototypes/new", "POST", input)
            assert.equal(result.status, 200, await result.text())
            assert.equal(messages.length, count + 1)
            const data = messages[count].prompt.split("\n\n").flatMap((paragraph) => {
              try {
                const value = JSON.parse(paragraph)
                return value && typeof value === "object" && "brief" in value ? [value] : []
              } catch {
                return []
              }
            })
            assert.equal(data.length, 1)
            assert.equal(data[0].brief, input.brief)
            assert.deepEqual(data[0].details, input.details)
            assert.equal(data[0].template.id, input.templateId)
          })
        }
        const oversized = {
          brief: "Help pet owners book a stay.",
          details: { change: "", audience: "", outcome: "" },
          templateId: "default",
          padding: "",
        }
        oversized.padding = "x".repeat(160_001 - Buffer.byteLength(JSON.stringify(oversized)))
        for (const { name, input, status } of [
          {
            name: "rejects a body exceeding 160000 bytes without sending a handoff",
            input: oversized,
            status: 413,
          },
          {
            name: "rejects a template identifier longer than 64 characters without sending a handoff",
            input: {
              brief: "Help pet owners book a stay.",
              details: { change: "", audience: "", outcome: "" },
              templateId: "t".repeat(65),
            },
            status: 422,
          },
        ]) {
          await t.test(name, async () => {
            const count = messages.length
            const result = await send("/api/prototypes/new", "POST", input)
            assert.equal(result.status, status, await result.text())
            assert.equal(messages.length, count)
          })
        }
        await t.test("creates on the branch checked out after the panel opened", async () => {
          execFileSync("git", ["switch", "-q", "-c", "prototype-after-open"], {
            cwd: initialContext.repositoryPath,
          })
          const count = messages.length
          const result = await send("/api/prototypes/new", "POST", {
            brief: "Help pet owners book a stay after switching.",
            details: { change: "", audience: "", outcome: "" },
            templateId: "default",
          })
          assert.equal(result.status, 200, await result.text())
          assert.equal(messages.length, count + 1)
        })
      } finally {
        await canvas.close()
        await new Promise((resolve) => hub.close(resolve))
      }
    })
  })
})
