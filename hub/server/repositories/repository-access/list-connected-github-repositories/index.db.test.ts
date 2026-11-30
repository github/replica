import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listConnectedGitHubRepositories } from "."

describe("listConnectedGitHubRepositories", () => {
  it("omits a local repository even when it has a GitHub ID", async () => {
    await prisma.repository.create({
      data: {
        defaultBranch: "trunk",
        githubRepositoryId: 8n,
        localPath: "/workspace/local",
        nameWithOwner: "local/project",
      },
    })
    await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 9n,
        nameWithOwner: "octo/connected",
      },
    })

    await expect(listConnectedGitHubRepositories(prisma)).resolves.toEqual([
      {
        defaultBranch: "main",
        githubRepositoryId: 9n,
        nameWithOwner: "octo/connected",
      },
    ])
  })
})
