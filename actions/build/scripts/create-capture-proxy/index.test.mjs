import assert from "node:assert/strict"
import { ClientRequest, createServer, request } from "node:http"
import { describe, it } from "node:test"

import { closeServer } from "../close-server/index.mjs"
import { listenOnLoopback } from "../listen-on-loopback/index.mjs"

import { createCaptureProxy } from "./index.mjs"

describe("createCaptureProxy()", () => {
  for (const sentHeaders of [false, true]) {
    it(`ends a failed upstream request ${sentHeaders ? "after" : "before"} sending headers`, async (t) => {
      const upstream = createServer((_incoming, response) => {
        response.writeHead(200)
        response.write("partial")
      })
      const port = await listenOnLoopback(upstream)
      t.after(() => {
        upstream.closeAllConnections()
        return closeServer(upstream)
      })
      const origin = `http://127.0.0.1:${port}`
      const { proxy, address } = await createCaptureProxy(origin)
      t.after(() => {
        proxy.closeAllConnections()
        return closeServer(proxy)
      })
      const originalOn = ClientRequest.prototype.on
      t.mock.method(ClientRequest.prototype, "on", function (event, listener) {
        if (event === "response" && this.getHeader("host") === `127.0.0.1:${port}`) {
          return originalOn.call(this, event, (response) => {
            if (sentHeaders) listener(response)
            this.emit("error", new Error("Upstream connection failed"))
            response.destroy()
          })
        }
        return originalOn.call(this, event, listener)
      })

      const result = await new Promise((resolve, reject) => {
        const client = request(address, { path: origin }, (response) => {
          response.resume()
          response.on("end", () => resolve(response.statusCode))
          response.on("error", () => resolve("disconnected"))
        })
        client.on("error", (error) => {
          if (error.code === "ECONNRESET") resolve("disconnected")
          else reject(error)
        })
        client.end()
      })

      assert.equal(result, sentHeaders ? "disconnected" : 502)
    })
  }
})
