import { createServer } from "node:http"

import { readPublicShareReaderSettings } from "../../domains/public-share-export/read-public-share-reader-settings/index.ts"
import { createPublicShareFileObjectReader } from "../../integrations/filesystem/create-public-share-object-reader/index.ts"
import { createPublicShareReader } from "../../routes/public-share-reader/index.ts"

const settings = readPublicShareReaderSettings(process.env)
const port = Number(process.env.PORT ?? 3003)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.")
}
const readObject =
  settings.storage.provider === "filesystem"
    ? createPublicShareFileObjectReader(settings.storage.directory)
    : (
        await import("../../integrations/azure-blob/create-public-share-object-reader/index.ts")
      ).createPublicShareBlobObjectReader(settings.storage)
const app = createPublicShareReader({
  origins: settings.origins,
  trustedProxyHops: settings.trustedProxyHops,
  readObject,
  // One JSON line per request on standard output, without identifiers, cookies or addresses.
  log: (entry) => process.stdout.write(`${JSON.stringify({ event: "request", ...entry })}\n`),
})
const server = createServer({ headersTimeout: 10_000, requestTimeout: 30_000 }, app)
// Container liveness can use a TCP probe; HTTP routes require the HTTPS ingress host.
server.listen(port, process.env.HOST ?? "127.0.0.1")
server.on("error", () => {
  console.error("Public share reader could not listen.")
  process.exitCode = 1
})
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close()
    setTimeout(() => server.closeAllConnections(), 15_000).unref()
  })
}
