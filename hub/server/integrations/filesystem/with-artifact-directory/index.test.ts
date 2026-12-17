import { randomUUID } from "node:crypto"
import { mkdir, rm } from "node:fs/promises"
import { resolve } from "node:path"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { withArtifactDirectory } from "."

describe("withArtifactDirectory()", () => {
  async function createDirectory() {
    const directory = resolve(`server/integrations/filesystem/.directory-test-${randomUUID()}`)
    await mkdir(directory)
    onTestFinished(() => rm(directory, { recursive: true, force: true }))
    return directory
  }

  function useNonLinuxPlatform() {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!
    Object.defineProperty(process, "platform", { value: "darwin" })
    onTestFinished(() => {
      Object.defineProperty(process, "platform", platform)
    })
  }

  it("uses a trusted directory by path on other platforms", async () => {
    const directory = await createDirectory()
    useNonLinuxPlatform()
    const options = { allowUnpinned: true }

    expect(await withArtifactDirectory(directory, (path) => Promise.resolve(path), options)).toBe(
      directory,
    )
    await expect(
      withArtifactDirectory(`${directory}/missing`, () => Promise.resolve(), options),
    ).rejects.toThrow("Artifact directory is unavailable.")
  })

  it("refuses other platforms unless the caller trusts the directory", async () => {
    const directory = await createDirectory()
    useNonLinuxPlatform()
    // Ambient local-development settings must not enable the unprotected fallback.
    vi.stubEnv("HUB_LOCAL_MODE", "true")
    vi.stubEnv("NODE_ENV", "development")
    const operation = vi.fn()

    for (const options of [undefined, { allowUnpinned: false }]) {
      await expect(withArtifactDirectory(directory, operation, options)).rejects.toThrow(
        "Artifact directory is unavailable.",
      )
    }
    expect(operation).not.toHaveBeenCalled()
  })
})
