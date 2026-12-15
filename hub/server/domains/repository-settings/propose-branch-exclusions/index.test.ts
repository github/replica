import { describe, expect, it, vi } from "vitest"

import { RepositorySettingsGitHubError } from "../../../integrations/github/create-repository-settings-client/errors"
import { readBranchExclusions } from "../read-branch-exclusions"
import type { RepositorySettingsClient } from "../types"
import { proposeBranchExclusions } from "."

function repositoryClient() {
  const snapshot = {
    nameWithOwner: "team/alpha",
    defaultBranch: "main",
    headSha: "a".repeat(40),
    configSha: "b".repeat(40),
    configText: JSON.stringify({
      version: 1,
      controls: { enabled: false },
      hub: { excludedBranches: ["fix/"], nested: { retained: true } },
    }),
    workflowFiles: [".github/workflows/replica.yml"],
  }
  const client = {
    readConfiguration: vi
      .fn<RepositorySettingsClient["readConfiguration"]>()
      .mockResolvedValue(snapshot),
    probePermissions: vi
      .fn<RepositorySettingsClient["probePermissions"]>()
      .mockResolvedValue({ state: "available", detail: "Allowed." }),
    createBranch: vi.fn<RepositorySettingsClient["createBranch"]>().mockResolvedValue(undefined),
    commitConfiguration: vi
      .fn<RepositorySettingsClient["commitConfiguration"]>()
      .mockResolvedValue(undefined),
    createPullRequest: vi.fn<RepositorySettingsClient["createPullRequest"]>().mockResolvedValue({
      number: 12,
      html_url: "https://github.com/team/alpha/pull/12",
    }),
  } satisfies RepositorySettingsClient
  return { client, snapshot }
}

describe("proposeBranchExclusions()", () => {
  it("preserves unrelated configuration and proposes on a unique branch, never the default branch", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const { settings } = await readBranchExclusions(client, repositoryId)
    const authorize = vi.fn().mockResolvedValue(undefined)
    const input = { prefixes: ["docs/", "chore/"], revision: settings.revision }

    const result = await proposeBranchExclusions(client, repositoryId, input, authorize)
    await proposeBranchExclusions(client, repositoryId, input, authorize)

    expect(result).toMatchObject({
      state: "created",
      pullRequestUrl: "https://github.com/team/alpha/pull/12",
    })
    const branches = client.createBranch.mock.calls.map(([branch]) => branch)
    expect(new Set(branches).size).toBe(2)
    for (const [index, branch] of branches.entries()) {
      expect(branch).not.toBe("main")
      expect(client.createBranch.mock.calls[index]).toEqual([branch, snapshot.headSha])
      const [committedBranch, text, previousSha] = client.commitConfiguration.mock.calls[index]!
      expect(committedBranch).toBe(branch)
      expect(previousSha).toBe(snapshot.configSha)
      expect(JSON.parse(text)).toEqual({
        version: 1,
        controls: { enabled: false },
        hub: { excludedBranches: ["docs/", "chore/"], nested: { retained: true } },
      })
      expect(client.createPullRequest.mock.calls[index]).toEqual([branch, "main"])
    }
    expect(authorize).toHaveBeenCalledTimes(8)
  })

  it("preserves valid saved bare prefixes byte-for-byte when another prefix is added", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const saved = ["fix", "@", "@/", "release./", "feature/x.lock"]
    client.readConfiguration.mockResolvedValue({
      ...snapshot,
      configText: JSON.stringify({ version: 1, hub: { excludedBranches: saved } }),
    })
    const { settings } = await readBranchExclusions(client, repositoryId)

    const result = await proposeBranchExclusions(
      client,
      repositoryId,
      { prefixes: [...saved, "docs/"], revision: settings.revision },
      vi.fn().mockResolvedValue(undefined),
    )

    expect(result.state).toBe("created")
    const [, text] = client.commitConfiguration.mock.calls[0]!
    expect(JSON.parse(text)).toEqual({
      version: 1,
      hub: { excludedBranches: [...saved, "docs/"] },
    })
  })

  it("preserves unsafe integer literals in unrelated configuration", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    client.readConfiguration.mockResolvedValue({
      ...snapshot,
      configText: '{"version":1,"retained":9007199254740993,"hub":{"excludedBranches":["fix/"]}}',
    })
    const { settings } = await readBranchExclusions(client, repositoryId)

    await proposeBranchExclusions(
      client,
      repositoryId,
      { prefixes: ["docs/"], revision: settings.revision },
      vi.fn().mockResolvedValue(undefined),
    )

    expect(client.commitConfiguration.mock.calls[0]![1]).toContain('"retained":9007199254740993')
  })

  it("adds the hub settings object without rounding unrelated integer literals", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    client.readConfiguration.mockResolvedValue({
      ...snapshot,
      configText: '{"version":1,"retained":9007199254740993}\n',
    })
    const { settings } = await readBranchExclusions(client, repositoryId)

    await proposeBranchExclusions(
      client,
      repositoryId,
      { prefixes: ["docs/"], revision: settings.revision },
      vi.fn().mockResolvedValue(undefined),
    )

    const configText = client.commitConfiguration.mock.calls[0]![1]
    expect(configText).toContain('"retained":9007199254740993')
    expect(JSON.parse(configText)).toMatchObject({
      version: 1,
      hub: { excludedBranches: ["docs/"] },
    })
  })

  it.each(["bad//prefix/", "feature/.hidden/", "feature/x.lock/"])(
    "rejects a malformed Git prefix before any GitHub reads, probes, or writes: %j",
    async (prefix) => {
      const { client } = repositoryClient()

      await expect(
        proposeBranchExclusions(
          client,
          "11111111-1111-4111-8111-111111111111",
          { prefixes: [prefix], revision: "a".repeat(64) },
          vi.fn().mockResolvedValue(undefined),
        ),
      ).rejects.toMatchObject({ status: 422, code: "invalid_prefixes" })
      expect(client.readConfiguration).not.toHaveBeenCalled()
      expect(client.probePermissions).not.toHaveBeenCalled()
      expect(client.createBranch).not.toHaveBeenCalled()
      expect(client.commitConfiguration).not.toHaveBeenCalled()
      expect(client.createPullRequest).not.toHaveBeenCalled()
    },
  )

  it("rejects a stale revision before probing or writing", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const { settings } = await readBranchExclusions(client, repositoryId)
    client.readConfiguration.mockResolvedValue({ ...snapshot, headSha: "c".repeat(40) })

    await expect(
      proposeBranchExclusions(
        client,
        repositoryId,
        { prefixes: [], revision: settings.revision },
        vi.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toMatchObject({ status: 409, code: "revision_conflict" })
    expect(client.probePermissions).not.toHaveBeenCalled()
    expect(client.createBranch).not.toHaveBeenCalled()
    expect(client.commitConfiguration).not.toHaveBeenCalled()
    expect(client.createPullRequest).not.toHaveBeenCalled()
  })

  it("reports an authorization failure before proposal work starts", async () => {
    const { client } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const { settings } = await readBranchExclusions(client, repositoryId)

    await expect(
      proposeBranchExclusions(
        client,
        repositoryId,
        { prefixes: [], revision: settings.revision },
        vi.fn().mockRejectedValue(new Error("Database unavailable.")),
      ),
    ).rejects.toMatchObject({ status: 503, code: "proposal_not_started" })
    expect(client.createBranch).not.toHaveBeenCalled()
    expect(client.commitConfiguration).not.toHaveBeenCalled()
    expect(client.createPullRequest).not.toHaveBeenCalled()
  })

  it.each(["missing", "unknown"] as const)(
    "does not write when current GitHub permissions are %s",
    async (state) => {
      const { client } = repositoryClient()
      const repositoryId = "11111111-1111-4111-8111-111111111111"
      const { settings } = await readBranchExclusions(client, repositoryId)
      client.probePermissions.mockResolvedValue({ state, detail: "Cannot authorize writes." })

      await expect(
        proposeBranchExclusions(
          client,
          repositoryId,
          { prefixes: [], revision: settings.revision },
          vi.fn().mockResolvedValue(undefined),
        ),
      ).rejects.toMatchObject({ status: state === "missing" ? 403 : 503 })
      expect(client.createBranch).not.toHaveBeenCalled()
      expect(client.commitConfiguration).not.toHaveBeenCalled()
      expect(client.createPullRequest).not.toHaveBeenCalled()
    },
  )

  it("stops writes when authorization is revoked after branch creation", async () => {
    const { client } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const { settings } = await readBranchExclusions(client, repositoryId)
    const authorize = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new Error("Repository administration was revoked."))

    const result = await proposeBranchExclusions(
      client,
      repositoryId,
      { prefixes: [], revision: settings.revision },
      authorize,
    )

    expect(result.state).toBe("partial")
    expect(result.branchUrl).toContain("https://github.com/team/alpha/tree/")
    expect(client.createBranch).toHaveBeenCalledOnce()
    expect(client.commitConfiguration).not.toHaveBeenCalled()
    expect(client.createPullRequest).not.toHaveBeenCalled()
  })

  it("keeps an unclassified branch-creation failure uncertain", async () => {
    const { client } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const { settings } = await readBranchExclusions(client, repositoryId)
    client.createBranch.mockRejectedValue(new Error("Connection interrupted."))

    const result = await proposeBranchExclusions(
      client,
      repositoryId,
      { prefixes: [], revision: settings.revision },
      vi.fn().mockResolvedValue(undefined),
    )

    expect(result.state).toBe("uncertain")
    expect(client.commitConfiguration).not.toHaveBeenCalled()
    expect(client.createPullRequest).not.toHaveBeenCalled()
  })

  it.each([
    { step: "createBranch", uncertain: true, expected: "uncertain" },
    { step: "commitConfiguration", uncertain: false, expected: "partial" },
    { step: "commitConfiguration", uncertain: true, expected: "uncertain" },
    { step: "createPullRequest", uncertain: false, expected: "partial" },
    { step: "createPullRequest", uncertain: true, expected: "uncertain" },
  ] as const)(
    "does not retry $step after a $expected result",
    async ({ step, uncertain, expected }) => {
      const { client } = repositoryClient()
      const repositoryId = "11111111-1111-4111-8111-111111111111"
      const { settings } = await readBranchExclusions(client, repositoryId)
      client[step].mockRejectedValue(
        new RepositorySettingsGitHubError(uncertain ? 503 : 403, uncertain),
      )

      const result = await proposeBranchExclusions(
        client,
        repositoryId,
        { prefixes: [], revision: settings.revision },
        vi.fn().mockResolvedValue(undefined),
      )

      expect(result.state).toBe(expected)
      const branch = client.createBranch.mock.calls[0]![0]
      expect(result.branchUrl).toBe(`https://github.com/team/alpha/tree/${branch}`)
      expect(client.createBranch).toHaveBeenCalledOnce()
      expect(client.commitConfiguration).toHaveBeenCalledTimes(step === "createBranch" ? 0 : 1)
      expect(client.createPullRequest).toHaveBeenCalledTimes(step === "createPullRequest" ? 1 : 0)
    },
  )

  it("does not commit an oversized replacement even when the existing file was small enough", async () => {
    const { client, snapshot } = repositoryClient()
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    client.readConfiguration.mockResolvedValue({
      ...snapshot,
      configText: JSON.stringify({ version: 1, retained: "é".repeat(8_000) }),
    })
    const { settings } = await readBranchExclusions(client, repositoryId)

    await expect(
      proposeBranchExclusions(
        client,
        repositoryId,
        {
          prefixes: Array.from({ length: 50 }, (_, index) => `prefix-${index}/`),
          revision: settings.revision,
        },
        vi.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toMatchObject({ status: 422, code: "configuration_too_large" })
    expect(client.createBranch).not.toHaveBeenCalled()
  })
})
