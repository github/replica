import { describe, expect, it, vi } from "vitest"

import { shareRepositoryPermissionLookups } from "."

const input = { githubRepositoryId: 42n, login: "Reviewer", subject: "501" }

describe("shareRepositoryPermissionLookups()", () => {
  it("shares one lookup between requests that arrive together", async () => {
    const read = shareRepositoryPermissionLookups()
    const load = vi.fn(() => Promise.resolve("write" as const))

    await expect(
      Promise.all([read(input, 3, load), read({ ...input, login: "reviewer" }, 3, load)]),
    ).resolves.toEqual(["write", "write"])
    expect(load).toHaveBeenCalledOnce()
  })

  it("checks current permission again once a lookup has settled", async () => {
    const read = shareRepositoryPermissionLookups()
    const load = vi
      .fn<() => Promise<"write" | "none">>()
      .mockResolvedValueOnce("write")
      .mockResolvedValueOnce("none")

    await expect(read(input, 3, load)).resolves.toBe("write")
    await expect(read(input, 3, load)).resolves.toBe("none")
  })

  it("does not share a failed lookup with later requests", async () => {
    const read = shareRepositoryPermissionLookups()
    const load = vi
      .fn<() => Promise<"read">>()
      .mockRejectedValueOnce(new Error("GitHub unavailable"))
      .mockResolvedValueOnce("read")

    await expect(read(input, 3, load)).rejects.toThrow("GitHub unavailable")
    await expect(read(input, 3, load)).resolves.toBe("read")
  })

  it("keeps access revisions, users, repositories and branches apart", async () => {
    const read = shareRepositoryPermissionLookups()
    const load = vi.fn(() => Promise.resolve("write" as const))

    await Promise.all([
      read(input, 3, load),
      read(input, 4, load),
      read({ ...input, subject: "502" }, 3, load),
      read({ ...input, githubRepositoryId: 43n }, 3, load),
      read({ ...input, branchName: "main" }, 3, load),
    ])
    expect(load).toHaveBeenCalledTimes(5)
  })
})
