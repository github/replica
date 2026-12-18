import type { GitHubWorkflowRun } from "../../../integrations/github/create-github-actions-client/types.ts"
import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function settleExcludedGitHubBuild(
  database: PrismaClient,
  run: GitHubWorkflowRun & { headBranch: string },
) {
  await database.build.updateMany({
    where: {
      state: { in: ["queued", "running"] },
      githubWorkflowRunId: BigInt(run.id),
      githubWorkflowRunAttempt: { lte: run.runAttempt },
      commitSha: run.headSha,
      prototype: {
        branchName: run.headBranch,
        branchDeletedAt: null,
        repository: { githubRepositoryId: BigInt(run.repositoryId), removedAt: null },
      },
    },
    data: {
      state: "superseded",
      finishedAt: run.updatedAt,
      workflowCompletedAt: run.status === "completed" ? run.updatedAt : null,
    },
  })
}
