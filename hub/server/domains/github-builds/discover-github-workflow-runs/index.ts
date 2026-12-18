import type { Logger } from "pino"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { GitHubWorkflowRun } from "../../../integrations/github/create-github-actions-client/types.ts"
import { listGitHubBuildRuns } from "../../../repositories/github-builds/list-github-build-runs/index.ts"
import { listGitHubBranchIdentities } from "../../../repositories/prototypes/list-github-branch-identities/index.ts"
import { listConnectedGitHubRepositories } from "../../../repositories/repository-access/list-connected-github-repositories/index.ts"
import { githubDeselectedWorkflowFailure } from "../../../utils/github-deselected-workflow-failure/index.ts"
import { isHubGeneratedBranch } from "../../../utils/is-hub-generated-branch/index.ts"
import type { GitHubWorkflowRunJob } from "../get-github-workflow-run-job-definition/index.ts"
import { refreshGitHubBranchHeads } from "../refresh-github-branch-heads/index.ts"

type SavedRun = Awaited<ReturnType<typeof listGitHubBuildRuns>>[number]
type DiscoveredRun = GitHubWorkflowRun & { branchExcluded?: boolean }

export interface DiscoverGitHubWorkflowRunsDependencies {
  database: PrismaClient
  listWorkflowRuns: (githubRepositoryId: number, createdAfter: Date) => Promise<DiscoveredRun[]>
  listBranchHeads: (
    githubRepositoryId: number,
  ) => Promise<{ branchName: string; commitSha: string }[]>
  isAncestor: (githubRepositoryId: number, base: string, head: string) => Promise<boolean>
  logger: Pick<Logger, "warn">
}

/**
 * A run is settled once its Build can no longer change: a successful Build whose
 * completed-run pass finished, a failed Build without unresolved attribution, a
 * deselected or superseded Build, or an older attempt that cannot reopen its Build.
 * Everything else still needs an import pass.
 */
function settled(run: GitHubWorkflowRun, saved: SavedRun[]) {
  return saved.some((build) => {
    if (build.branchName !== run.headBranch || build.commitSha !== run.headSha) return false
    if (build.branchDeletedAt !== null) return true
    if (build.state === "superseded") {
      return (
        !build.supersededByBranchExclusion ||
        (build.runId !== null &&
          (build.runId > run.id || (build.runId === run.id && build.runAttempt >= run.runAttempt)))
      )
    }
    if (build.runId !== run.id) {
      if (build.state === "successful") {
        return build.runCompletions.some(
          (completed) => completed.runId === run.id && completed.runAttempt >= run.runAttempt,
        )
      }
      return build.runId !== null && build.runId > run.id
    }
    if (
      build.state === "failed" &&
      (build.authorProvider !== null || build.failureSummary === githubDeselectedWorkflowFailure)
    ) {
      return build.runAttempt >= run.runAttempt
    }
    return (
      build.runAttempt > run.runAttempt ||
      (build.runAttempt === run.runAttempt &&
        (build.state === "successful" || build.state === "failed") &&
        build.workflowCompletedAt !== null)
    )
  })
}

/**
 * Polls each connected repository for recent Replica runs whose import webhooks may
 * have been missed. One repository's failure does not block the others.
 */
export async function discoverGitHubWorkflowRuns(
  {
    database,
    listWorkflowRuns,
    listBranchHeads,
    isAncestor,
    logger,
  }: DiscoverGitHubWorkflowRunsDependencies,
  { createdAfter }: { createdAfter: Date },
): Promise<GitHubWorkflowRunJob[]> {
  const jobs: GitHubWorkflowRunJob[] = []
  for (const repository of await listConnectedGitHubRepositories(database)) {
    const githubRepositoryId = Number(repository.githubRepositoryId)
    try {
      await refreshGitHubBranchHeads({ database, listBranchHeads, isAncestor }, githubRepositoryId)
    } catch (error) {
      logger.warn({ err: error, githubRepositoryId }, "GitHub branch head discovery failed")
    }
    try {
      const identities = await listGitHubBranchIdentities(database, githubRepositoryId)
      const runs = (await listWorkflowRuns(githubRepositoryId, createdAfter)).filter((run) => {
        if (!run.headBranch || isHubGeneratedBranch(run.headBranch)) return false
        const owner = identities.get(run.headBranch)
        return !(
          owner?.branchIdentityStartedAt &&
          run.createdAt <= owner.branchIdentityStartedAt &&
          run.headSha !== owner.branchHeadSha
        )
      })
      const saved = await listGitHubBuildRuns(database, {
        githubRepositoryId,
        runs,
      })
      for (const run of runs) {
        if (run.branchExcluded) {
          if (
            saved.some(
              (build) =>
                build.runId === run.id &&
                build.branchName === run.headBranch &&
                build.commitSha === run.headSha &&
                build.runAttempt <= run.runAttempt &&
                (build.state === "queued" ||
                  build.state === "running" ||
                  (build.state === "superseded" &&
                    build.supersededByBranchExclusion &&
                    build.runAttempt < run.runAttempt) ||
                  (run.status === "completed" &&
                    (build.state === "successful" || build.state === "failed") &&
                    (build.workflowCompletedAt === null || build.runAttempt < run.runAttempt))),
            )
          )
            jobs.push({ githubRepositoryId, runId: run.id })
          continue
        }
        if (!settled(run, saved)) jobs.push({ githubRepositoryId, runId: run.id })
      }
    } catch (error) {
      logger.warn({ err: error, githubRepositoryId }, "GitHub workflow run discovery failed")
    }
  }
  return jobs
}
