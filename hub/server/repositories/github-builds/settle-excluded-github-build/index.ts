import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function settleExcludedGitHubBuild(
  database: PrismaClient,
  run: {
    id: number
    runAttempt: number
    repositoryId: number
    headBranch: string
    headSha: string
    status: string
    updatedAt: Date
  },
) {
  const owned = {
    githubWorkflowRunId: BigInt(run.id),
    githubWorkflowRunAttempt: { lte: run.runAttempt },
    commitSha: run.headSha,
    prototype: {
      branchName: run.headBranch,
      branchDeletedAt: null,
      repository: { githubRepositoryId: BigInt(run.repositoryId), removedAt: null },
    },
  }
  await database.$transaction(async (transaction) => {
    const retired = await transaction.build.updateMany({
      where: {
        ...owned,
        OR: [
          { state: { in: ["queued", "running"] } },
          {
            state: "superseded",
            supersededByBranchExclusion: true,
            githubWorkflowRunAttempt: { lt: run.runAttempt },
          },
        ],
      },
      data: {
        state: "superseded",
        supersededByBranchExclusion: true,
        githubWorkflowRunAttempt: run.runAttempt,
        startedAt: null,
        finishedAt: run.updatedAt,
        workflowCompletedAt: run.status === "completed" ? run.updatedAt : null,
      },
    })
    // If dist import won the race, settle its completed run without changing the Build.
    if (retired.count === 0 && run.status === "completed") {
      await transaction.build.updateMany({
        where: {
          ...owned,
          state: { in: ["successful", "failed"] },
          OR: [{ workflowCompletedAt: null }, { githubWorkflowRunAttempt: { lt: run.runAttempt } }],
        },
        data: { githubWorkflowRunAttempt: run.runAttempt, workflowCompletedAt: run.updatedAt },
      })
    }
  })
}
