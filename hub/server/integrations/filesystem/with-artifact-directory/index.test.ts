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

  it("uses the configured directory on other platforms during local development", async () => {
    const directory = await createDirectory()
    useNonLinuxPlatform()
    vi.stubEnv("HUB_LOCAL_MODE", "true")
    vi.stubEnv("NODE_ENV", "development")

    expect(await withArtifactDirectory(directory, (path) => Promise.resolve(path))).toBe(directory)
    await expect(
      withArtifactDirectory(`${directory}/missing`, () => Promise.resolve()),
    ).rejects.toThrow("Artifact directory is unavailable.")
  })

  it("refuses other platforms outside local development", async () => {
    const directory = await createDirectory()
    useNonLinuxPlatform()
    vi.stubEnv("HUB_LOCAL_MODE", "true")
    vi.stubEnv("NODE_ENV", "production")
    const operation = vi.fn()

    await expect(withArtifactDirectory(directory, operation)).rejects.toThrow(
      "Artifact directory is unavailable.",
    )
    expect(operation).not.toHaveBeenCalled()
  })
})
