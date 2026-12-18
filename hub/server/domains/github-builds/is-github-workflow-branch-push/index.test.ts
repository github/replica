import { describe, expect, it } from "vitest"

import type { GitHubWorkflowRun } from "../../../integrations/github/create-github-actions-client/types.ts"
import { isGitHubWorkflowBranchPush } from "."

const run: GitHubWorkflowRun = {
  id: 1,
  runAttempt: 1,
  path: ".github/workflows/replica.yml",
  event: "push",
  headBranch: "prototype/welcome",
  headSha: "a".repeat(40),
  status: "completed",
  conclusion: "success",
  htmlUrl: "https://github.com/team/prototype/actions/runs/1",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:01:00Z"),
  repositoryId: 123,
  actor: { id: 1, login: "octocat", avatarUrl: null },
}

describe("isGitHubWorkflowBranchPush()", () => {
  it.each(["replica/install-workflow", "replica/branch-exclusions/123"])(
    "rejects Hub-generated branch %s",
    (headBranch) => {
      expect(isGitHubWorkflowBranchPush(123, { ...run, headBranch })).toBe(false)
    },
  )

  it("accepts a user branch push", () => {
    expect(isGitHubWorkflowBranchPush(123, run)).toBe(true)
  })
})
