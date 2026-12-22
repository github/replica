import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../integrations/prisma", () => {
  throw new Error("synthetic database connection detail")
})

import { runPrivatePreviewReplay } from "."

describe("runPrivatePreviewReplay()", () => {
  function replayArgs() {
    return [
      "--repository-id",
      "123",
      "--run-id",
      "456",
      "--build-id",
      "00000000-0000-4000-8000-000000000000",
    ]
  }

  beforeEach(({ onTestFinished }) => {
    const originalExitCode = process.exitCode
    process.exitCode = undefined
    onTestFinished(() => {
      process.exitCode = originalExitCode
    })
    vi.stubEnv("LOG_LEVEL", "silent")
  })

  it("reports the failed step and the writer configuration message", async () => {
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_ENABLED", "yes")
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)

    await runPrivatePreviewReplay(replayArgs())

    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      "Private preview replay failed at step: read writer settings. Set HUB_PRIVATE_PREVIEW_WRITE_ENABLED to true or false.\n",
    )
    expect(process.exitCode).toBe(1)
  })

  it("reports only the fixed step message for unexpected failures", async () => {
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_ENABLED", "true")
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID", "123")
    vi.stubEnv("ARTIFACT_STORAGE_PROVIDER", "filesystem")
    vi.stubEnv("ARTIFACT_STORAGE_DIRECTORY", "/artifacts")
    vi.stubEnv("HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY", "/private-previews")
    vi.stubEnv("AZURE_STORAGE_ACCOUNT", undefined)
    vi.stubEnv("AZURE_STORAGE_CONTAINER", undefined)
    vi.stubEnv("AZURE_CLIENT_ID", undefined)
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)

    await runPrivatePreviewReplay(replayArgs())

    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      "Private preview replay failed at step: find the Build. Check runtime configuration, service access, and publication logs.\n",
    )
    expect(process.exitCode).toBe(1)
  })
})
