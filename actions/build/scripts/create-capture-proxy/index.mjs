import { createServer, request } from "node:http"

import { listenOnLoopback } from "../listen-on-loopback/index.mjs"

export async function createCaptureProxy(allowedOrigin) {
  const proxy = createServer((incoming, response) => {
    let target
    try {
      target = new URL(incoming.url)
    } catch {
      response.writeHead(400).end()
      return
    }
    if (target.origin !== allowedOrigin) {
      response.writeHead(403).end()
      return
    }
    const outgoing = request(target, {
      method: incoming.method,
      headers: { ...incoming.headers, host: target.host },
    })
    outgoing.on("response", (upstream) => {
      response.writeHead(upstream.statusCode ?? 502, upstream.headers)
      upstream.on("error", (error) => response.destroy(error))
      upstream.pipe(response)
    })
    outgoing.on("error", (error) => {
      if (response.headersSent) response.destroy(error)
      else response.writeHead(502).end()
    })
    incoming.pipe(outgoing)
  })
  proxy.on("connect", (_request, socket) => socket.destroy())
  proxy.on("upgrade", (_request, socket) => socket.destroy())
  const port = await listenOnLoopback(proxy)
  return { proxy, address: `http://127.0.0.1:${port}` }
}
