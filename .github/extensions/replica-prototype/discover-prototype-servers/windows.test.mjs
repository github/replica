import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { it } from "node:test"

import { replicaPreviewRegistration } from "../../../../starters/shared/scripts/register-preview-server.mts"
import { discoverPrototypeServers } from "./index.mjs"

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
