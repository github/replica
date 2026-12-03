import { randomUUID } from "node:crypto"
import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import type { Plugin } from "vite"

export function replicaPreviewRegistration(): Plugin {
  return {
    name: "replica-preview-registration",
    apply: "serve",
    configureServer(server) {
      const listener = server.httpServer
      if (!listener) return

      const id = randomUUID()
      let registration: string | undefined
      server.middlewares.use((request, response, next) => {
        if (
          request.method !== "GET" ||
          request.url !== "/__replica/preview/v1" ||
          !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
        ) {
          next()
          return
        }
        response.writeHead(204, { "Cache-Control": "no-store", "X-Replica-Preview": id }).end()
      })

      listener.once("listening", () => {
        const address = listener.address()
        if (!address || typeof address === "string") return
        const host = ["127.0.0.1", "0.0.0.0"].includes(address.address)
          ? "127.0.0.1"
          : ["::1", "::"].includes(address.address)
            ? "[::1]"
            : null
        if (!host) return

        const protocol = server.config.server.https ? "https" : "http"
        const base = server.config.base
        const url = `${protocol}://${host}:${address.port}${base.startsWith("/") && !base.startsWith("//") ? base : "/"}`
        try {
          const directory = realpathSync.native(server.config.root)
          const state = path.join(directory, ".replica")
          const previews = path.join(state, "preview-v1")
          for (const folder of [state, previews]) {
            mkdirSync(folder, { recursive: true })
            if (!lstatSync(folder).isDirectory()) throw new Error("Linked preview directory.")
          }
          const file = path.join(previews, `${Date.now()}-${id}.json`)
          const temporary = `${file}.tmp`
          writeFileSync(temporary, JSON.stringify({ url, pid: process.pid, directory }), {
            flag: "wx",
            mode: 0o600,
          })
          try {
            renameSync(temporary, file)
          } finally {
            rmSync(temporary, { force: true })
          }
          registration = file
        } catch {
          server.config.logger.warn(
            "Replica could not register the dev server for discovery. Paste its URL in the canvas instead.",
          )
        }
      })

      listener.once("close", () => {
        if (!registration) return
        try {
          rmSync(registration, { force: true })
        } catch {
          server.config.logger.warn(
            "Replica could not remove the closed dev server's registration.",
          )
        }
      })
    },
  }
}
