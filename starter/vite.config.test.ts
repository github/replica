// @vitest-environment node
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build, createServer, preview } from "vite"
import { expect, it } from "vitest"

const starter = fileURLToPath(new URL("./", import.meta.url))

it("registers the actual dev URL until shutdown without injecting Replica into app HTML", async () => {
  const workspace = await mkdtemp(".replica-vite-test-")
  try {
    const root = await realpath(workspace)
    const registry = path.join(root, ".replica", "preview-v1")
    const base = "/prototype/"
    const outDir = path.join(root, "dist")
    const config = {
      root,
      base,
      configFile: path.join(starter, "vite.config.ts"),
      cacheDir: path.join(root, "cache"),
      logLevel: "silent" as const,
      build: { outDir },
    }
    await writeFile(path.join(root, "index.html"), "<!doctype html><main>Starter fixture</main>")

    const dev = await createServer({ ...config, server: { host: "127.0.0.1", port: 0 } })
    try {
      await dev.listen()
      const address = dev.httpServer?.address()
      if (!address || typeof address === "string") throw new Error("Missing Vite address")
      const url = `http://127.0.0.1:${address.port}${base}`
      await expect.poll(() => registrations(registry)).toHaveLength(1)
      const [name] = await registrations(registry)
      const id = name?.match(/^\d{13}-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.json$/)?.[1]
      if (!name || !id) throw new Error(`Invalid preview registration: ${name}`)
      const registration = JSON.parse(await readFile(path.join(registry, name), "utf8"))
      expect(registration).toMatchObject({ url, pid: process.pid })

      const marker = await fetch(new URL("/__replica/preview/v1", url), { redirect: "manual" })
      expect(marker.status).toBe(204)
      expect(marker.headers.get("X-Replica-Preview")).toBe(id)
      const html = await (await fetch(url)).text()
      expect(html).toContain("Starter fixture")
      expect(html).not.toContain("__replica")
    } finally {
      await dev.close()
    }

    expect(await registrations(registry)).toEqual([])
    await build(config)
    expect(await registrations(registry)).toEqual([])
    expect(await readFile(path.join(outDir, "index.html"), "utf8")).not.toContain("__replica")

    const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } })
    try {
      const address = server.httpServer?.address()
      if (!address || typeof address === "string") throw new Error("Missing Vite address")
      const url = `http://127.0.0.1:${address.port}${base}`
      const html = await (await fetch(url)).text()
      expect(html).toContain("Starter fixture")
      expect(html).not.toContain("__replica")
      expect(await registrations(registry)).toEqual([])
    } finally {
      await server.close()
    }
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
}, 30_000)

async function registrations(directory: string) {
  try {
    return (await readdir(directory)).filter((name) => name.endsWith(".json"))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
}
