import { describe, expect, it, vi } from "vitest"

import { readVideoUploadLimit } from "./index"

const api = vi.hoisted(() => vi.fn<(endpoint: string) => unknown>())
vi.mock("node:child_process", async () => {
  const { promisify } = await import("node:util")
  function execFile() {
    throw new Error("Use the promisified command.")
  }
  return {
    execFile: Object.assign(execFile, {
      [promisify.custom]: (_file: string, args: string[]) =>
        Promise.resolve({ stdout: JSON.stringify(api(args[3]!)), stderr: "" }),
    }),
  }
})

describe("readVideoUploadLimit()", () => {
  it.each([
    ["enterprise", "write", 100_000_000],
    ["free", "write", 10_000_000],
    [null, "write", 10_000_000],
    ["enterprise", "read", 10_000_000],
  ])(
    "uses owner plan %s and uploader permission %s to select the allowance",
    async (plan, permission, bytes) => {
      api.mockImplementation((endpoint) => {
        if (endpoint === "repos/team/app")
          return {
            owner: { login: "team", type: "Organization" },
            push: true,
            visibility: "public",
          }
        if (endpoint === "user") return { login: "contributor", plan: "free" }
        if (endpoint === "orgs/team") return { plan }
        if (endpoint.endsWith("/permission")) return { permission }
        throw new Error(`Unexpected request: ${endpoint}`)
      })
      const result = await readVideoUploadLimit("team/app")
      expect(result.bytes).toBe(bytes)
      if (plan === null || permission === "read") expect(result.reason).toContain("unknown")
    },
  )

  it("warns and uses 10 MB when plan metadata cannot be read", async () => {
    api.mockImplementation((endpoint) => {
      if (endpoint === "repos/team/app")
        return { owner: { login: "team", type: "Organization" }, push: true, visibility: "public" }
      throw new Error("HTTP 403")
    })
    const result = await readVideoUploadLimit("team/app")
    expect(result.bytes).toBe(10_000_000)
    expect(result.reason).toContain("Could not read")
  })

  it("does not mistake denied repository access for a usable free-plan target", async () => {
    api.mockReturnValue({
      owner: { login: "team", type: "Organization" },
      push: false,
      visibility: "public",
    })
    await expect(readVideoUploadLimit("team/app")).rejects.toThrow("push access")
    expect(api).toHaveBeenCalledTimes(1)
  })
})
