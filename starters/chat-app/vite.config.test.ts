// @vitest-environment node
import { copyFile, cp, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build, createServer, preview } from "vite"
import { expect, it } from "vitest"

const root = fileURLToPath(new URL("./", import.meta.url))
const markerPath = "/__replica/preview/v1"

function loopbackOrigin(address: { port: number } | string | null | undefined) {
  if (!address || typeof address === "string") throw new Error("Missing Vite address")
  return `http://127.0.0.1:${address.port}`
}

async function expectOrdinaryApp(url: string) {
  const response = await fetch(url, { redirect: "manual" })
  expect(response.ok).toBe(true)
  expect(response.headers.get("Content-Type")).toContain("text/html")
  expect(await response.text()).not.toContain("__replica")
}

it("serves the ordinary app and registers only the dev server", async () => {
  const workspace = await mkdtemp(path.join(root, ".replica-vite-test-"))
  const registrations = path.join(workspace, ".replica", "preview-v1")
  const base = "/prototype/"
  const config = {
    root: workspace,
    configFile: path.join(root, "vite.config.ts"),
    base,
    cacheDir: path.join(workspace, ".vite"),
    logLevel: "silent" as const,
    build: { outDir: path.join(workspace, "dist"), emptyOutDir: true },
  }
  try {
    await copyFile(path.join(root, "index.html"), path.join(workspace, "index.html"))
    await cp(path.join(root, "src"), path.join(workspace, "src"), { recursive: true })
    await cp(path.join(root, "public"), path.join(workspace, "public"), { recursive: true })

    await build(config)
    const production = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } })
    try {
      const origin = loopbackOrigin(production.httpServer.address())
      await expectOrdinaryApp(`${origin}${base}`)
      const marker = await fetch(`${origin}${markerPath}`, { redirect: "manual" })
      await marker.body?.cancel()
      expect(marker.status).not.toBe(204)
      expect(marker.headers.has("X-Replica-Preview")).toBe(false)
      const files = await readdir(registrations).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error
        return []
      })
      expect(files).toEqual([])
    } finally {
      await production.close()
    }

    const dev = await createServer({ ...config, server: { host: "127.0.0.1", port: 0 } })
    try {
      await dev.listen()
      const origin = loopbackOrigin(dev.httpServer?.address())
      const url = `${origin}${base}`
      await expectOrdinaryApp(url)
      const marker = await fetch(`${origin}${markerPath}`, { redirect: "manual" })
      await marker.body?.cancel()
      expect(marker.status).toBe(204)
      const id = marker.headers.get("X-Replica-Preview")
      expect(id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
      const files = await readdir(registrations)
      expect(files).toEqual([expect.stringMatching(new RegExp(`^\\d{13}-${id}\\.json$`))])
      const record = JSON.parse(await readFile(path.join(registrations, files[0]), "utf8"))
      expect(record).toMatchObject({ url, pid: process.pid, directory: await realpath(workspace) })
    } finally {
      await dev.close()
    }
  } finally {
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 })
  }
}, 30_000)
