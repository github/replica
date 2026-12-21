import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { describe, expect, it, onTestFinished } from "vitest"

describe("Hub development server", () => {
  it("serves the Hub shell with Primer loaded in Node", async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url))
    const cacheDir = await mkdtemp(join(root, "node_modules/.vite-hub-test-"))
    onTestFinished(() => rm(cacheDir, { recursive: true, force: true }))
    const server = await createServer({
      root,
      configFile: join(root, "vite.config.ts"),
      cacheDir,
      logLevel: "silent",
      server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
    })
    onTestFinished(() => server.close())

    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === "string") throw new Error("Hub server did not start.")
    const response = await fetch(`http://127.0.0.1:${address.port}/`)
    const html = await response.text()

    expect(response.status, html).toBe(200)
    expect(html).toContain("<title>Replica Hub</title>")
  }, 30_000)
})
