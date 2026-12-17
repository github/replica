import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"

describe("local on-demand worker startup", () => {
  it("selects the supported worker runtime and filesystem storage with local mode enabled", async () => {
    vi.resetModules()
    vi.stubEnv("HUB_LOCAL_MODE", "false")
    vi.stubEnv("RUNTIME_MODE", "scheduled")
    vi.stubEnv("ARTIFACT_STORAGE_PROVIDER", undefined)
    vi.stubEnv("ARTIFACT_STORAGE_DIRECTORY", undefined)
    vi.doMock("dotenv/config", () => {
      process.env.HUB_LOCAL_MODE = "false"
      process.env.RUNTIME_MODE = "scheduled"
      return {}
    })
    const start = vi.fn()
    vi.doMock("../../index.ts", () => {
      start({
        localMode: process.env.HUB_LOCAL_MODE,
        runtimeMode: process.env.RUNTIME_MODE,
        provider: process.env.ARTIFACT_STORAGE_PROVIDER,
        directory: process.env.ARTIFACT_STORAGE_DIRECTORY,
      })
      return {}
    })

    await import(".")

    expect(start).toHaveBeenCalledExactlyOnceWith({
      localMode: "true",
      runtimeMode: "on-demand",
      provider: "filesystem",
      directory: resolve("storage/artifacts"),
    })
  })
})
