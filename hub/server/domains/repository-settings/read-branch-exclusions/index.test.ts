import { describe, expect, it, vi } from "vitest"

import { readBranchExclusions } from "."

describe("readBranchExclusions()", () => {
  it("treats a missing exclusion list as empty and reports a missing Build workflow without writing", async () => {
    const client = {
      readConfiguration: vi.fn().mockResolvedValue({
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        headSha: "a".repeat(40),
        configSha: null,
        configText: '{"version":1}',
        workflowFiles: [],
      }),
      probePermissions: vi.fn(),
      createBranch: vi.fn(),
      commitConfiguration: vi.fn(),
      createPullRequest: vi.fn(),
    }

    const result = await readBranchExclusions(client, "11111111-1111-4111-8111-111111111111")

    expect(result.settings.prefixes).toEqual([])
    expect(result.settings.workflow.state).toBe("missing")
    expect(result.settings.configText).toBe('{"version":1}')
    expect(client.probePermissions).not.toHaveBeenCalled()
    expect(client.createBranch).not.toHaveBeenCalled()
    expect(client.commitConfiguration).not.toHaveBeenCalled()
    expect(client.createPullRequest).not.toHaveBeenCalled()
  })

  it.each([
    "{",
    '{"version":2}',
    '{"version":1,"hub":[]}',
    '{"version":1,"hub":{"excludedBranches":null}}',
    '{"version":1,"hub":{"excludedBranches":["fix/","fix/"]}}',
  ])("rejects invalid stored configuration rather than replacing it: %s", async (configText) => {
    const client = {
      readConfiguration: vi.fn().mockResolvedValue({
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        headSha: "a".repeat(40),
        configSha: "b".repeat(40),
        configText,
        workflowFiles: null,
      }),
      probePermissions: vi.fn(),
      createBranch: vi.fn(),
      commitConfiguration: vi.fn(),
      createPullRequest: vi.fn(),
    }

    await expect(
      readBranchExclusions(client, "11111111-1111-4111-8111-111111111111"),
    ).rejects.toMatchObject({ status: 422, code: "invalid_configuration" })
    expect(client.createBranch).not.toHaveBeenCalled()
  })
})
