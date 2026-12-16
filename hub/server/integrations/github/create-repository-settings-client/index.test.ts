import { generateKeyPairSync } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { createRepositorySettingsClient } from "."

function credentials() {
  return {
    appId: "12",
    installationId: "34",
    privateKey: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey,
  }
}

describe("createRepositorySettingsClient()", () => {
  it("reads and probes without repository writes, then writes only through a newly created branch", async () => {
    const headSha = "a".repeat(40)
    const configSha = "b".repeat(40)
    const directorySha = "c".repeat(40)
    const configText = '{"version":1,"hub":{"excludedBranches":["fix/"]}}'
    let permissionAvailable = true
    function respond(url: Parameters<typeof fetch>[0], init?: RequestInit) {
      const path = new URL(url instanceof Request ? url.url : url).pathname
      const method = init?.method
      if (path === "/app/installations/34/access_tokens")
        return Response.json({
          token: "synthetic-token",
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          permissions: { contents: "write", pull_requests: "write" },
        })
      if (path === "/app/installations/34")
        return Response.json({
          id: 34,
          app_id: 12,
          suspended_at: null,
          permissions: {
            contents: permissionAvailable ? "write" : "read",
            pull_requests: "write",
          },
        })
      if (path === "/repositories/56")
        return Response.json({ id: 56, full_name: "team/alpha", default_branch: "main" })
      if (path === "/repositories/56/git/ref/heads/main")
        return Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: headSha } })
      if (path === `/repositories/56/git/trees/${headSha}`)
        return Response.json({
          truncated: false,
          tree: [{ path: ".github", type: "tree", mode: "040000", sha: directorySha }],
        })
      if (path === `/repositories/56/git/trees/${directorySha}`)
        return Response.json({
          truncated: false,
          tree: [{ path: "replica.json", type: "blob", mode: "100644", sha: configSha }],
        })
      if (path === `/repositories/56/git/blobs/${configSha}`)
        return Response.json({
          sha: configSha,
          encoding: "base64",
          size: Buffer.byteLength(configText),
          content: Buffer.from(configText).toString("base64"),
        })
      if (path === "/repositories/56/git/refs" && method === "POST") {
        const body = JSON.parse(init!.body as string) as { ref: string; sha: string }
        return Response.json({ ref: body.ref, object: { type: "commit", sha: body.sha } })
      }
      if (path === "/repositories/56/contents/.github/replica.json" && method === "PUT")
        return Response.json({ commit: { sha: "d".repeat(40) } })
      if (path === "/repositories/56/pulls" && method === "POST")
        return Response.json({ number: 12, html_url: "https://github.com/team/alpha/pull/12" })
      throw new Error(`Unexpected GitHub request: ${method} ${path}`)
    }
    const request = vi.fn<typeof fetch>((url, init) => Promise.resolve(respond(url, init)))
    const client = createRepositorySettingsClient(
      { credentials: credentials(), githubRepositoryId: 56n },
      request,
    )

    expect(await client.readConfiguration()).toMatchObject({ configText, configSha, headSha })
    expect((await client.probePermissions()).state).toBe("available")
    function repositoryWrites() {
      return request.mock.calls.filter(([url, init]) => {
        const path = new URL(url instanceof Request ? url.url : url.toString()).pathname
        return !path.startsWith("/app/") && init?.method !== "GET"
      })
    }
    expect(repositoryWrites()).toEqual([])
    await expect(client.createBranch("main", headSha)).rejects.toThrow()
    await expect(client.commitConfiguration("main", configText, configSha)).rejects.toThrow()
    await expect(client.createPullRequest("main", "main")).rejects.toThrow()
    expect(repositoryWrites()).toEqual([])

    const branch = "replica/branch-exclusions/unique-proposal"
    await client.createBranch(branch, headSha)
    await client.commitConfiguration(branch, configText, configSha)
    await client.createPullRequest(branch, "main")
    const writes = repositoryWrites()
    expect(writes).toHaveLength(3)
    expect(JSON.parse(writes[0]![1]!.body as string)).toEqual({
      ref: `refs/heads/${branch}`,
      sha: headSha,
    })
    expect(writes.every(([, init]) => init?.method !== "PATCH")).toBe(true)
    expect(JSON.parse(writes[1]![1]!.body as string)).toMatchObject({
      branch,
      sha: configSha,
      content: Buffer.from(configText).toString("base64"),
    })

    permissionAvailable = false
    expect((await client.probePermissions()).state).toBe("missing")
    await expect(
      client.createBranch("replica/branch-exclusions/another", headSha),
    ).rejects.toThrow()
    expect(repositoryWrites()).toHaveLength(3)
  })

  it("does not mistake an unreadable config blob for an absent file", async () => {
    const headSha = "a".repeat(40)
    const directorySha = "b".repeat(40)
    const configSha = "c".repeat(40)
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          token: "synthetic-read-token",
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          permissions: { contents: "read" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ id: 56, full_name: "team/alpha", default_branch: "main" }),
      )
      .mockResolvedValueOnce(
        Response.json({ ref: "refs/heads/main", object: { type: "commit", sha: headSha } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          truncated: false,
          tree: [{ path: ".github", type: "tree", mode: "040000", sha: directorySha }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          truncated: false,
          tree: [{ path: "replica.json", type: "blob", mode: "100644", sha: configSha }],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    const client = createRepositorySettingsClient(
      { credentials: credentials(), githubRepositoryId: 56n },
      request,
    )

    await expect(client.readConfiguration()).rejects.toMatchObject({ status: 404 })
    expect(request).toHaveBeenCalledTimes(6)
  })

  it("does not retry or hide an unconfirmed branch creation", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          id: 34,
          app_id: 12,
          suspended_at: null,
          permissions: { contents: "write", pull_requests: "write" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          token: "synthetic-write-token",
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          permissions: { contents: "write", pull_requests: "write" },
        }),
      )
      .mockRejectedValueOnce(new TypeError("Connection closed after GitHub accepted the write."))
    const client = createRepositorySettingsClient(
      { credentials: credentials(), githubRepositoryId: 56n },
      request,
    )
    expect((await client.probePermissions()).state).toBe("available")

    await expect(
      client.createBranch("replica/branch-exclusions/unique-proposal", "a".repeat(40)),
    ).rejects.toMatchObject({ uncertain: true })
    expect(request).toHaveBeenCalledTimes(3)
  })
})
