import { randomUUID } from "node:crypto"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, onTestFinished } from "vitest"

import { applyLocalArtifactStorageDefaults } from "."

async function createRoot() {
  const root = await mkdtemp(join(tmpdir(), "hub-local-storage-"))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}

describe("applyLocalArtifactStorageDefaults()", () => {
  it("selects and creates the default filesystem directory", async () => {
    const root = await createRoot()
    const environment: NodeJS.ProcessEnv = {}

    await applyLocalArtifactStorageDefaults(environment, root)

    expect(environment).toEqual({
      ARTIFACT_STORAGE_PROVIDER: "filesystem",
      ARTIFACT_STORAGE_DIRECTORY: join(root, "storage/artifacts"),
    })
    expect((await stat(join(root, "storage/artifacts"))).isDirectory()).toBe(true)
  })

  it("preserves and creates an explicitly configured directory", async () => {
    const root = await createRoot()
    const directory = join(root, `configured-${randomUUID()}`, "artifacts")
    const environment: NodeJS.ProcessEnv = { ARTIFACT_STORAGE_DIRECTORY: directory }

    await applyLocalArtifactStorageDefaults(environment, root)

    expect(environment.ARTIFACT_STORAGE_DIRECTORY).toBe(directory)
    expect((await stat(directory)).isDirectory()).toBe(true)
    await expect(stat(join(root, "storage"))).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("keeps an explicitly empty directory so configuration still fails", async () => {
    const root = await createRoot()
    const environment: NodeJS.ProcessEnv = { ARTIFACT_STORAGE_DIRECTORY: "" }

    await applyLocalArtifactStorageDefaults(environment, root)

    expect(environment.ARTIFACT_STORAGE_DIRECTORY).toBe("")
    await expect(stat(join(root, "storage"))).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("leaves another provider's settings untouched", async () => {
    const root = await createRoot()
    const environment: NodeJS.ProcessEnv = { ARTIFACT_STORAGE_PROVIDER: "azure" }

    await applyLocalArtifactStorageDefaults(environment, root)

    expect(environment).toEqual({ ARTIFACT_STORAGE_PROVIDER: "azure" })
  })
})
