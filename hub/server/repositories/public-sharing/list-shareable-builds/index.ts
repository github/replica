import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { shareableBuildFilter } from "../../../utils/shareable-build-filter/index.ts"

export async function listShareableBuilds(
  database: PrismaClient,
  input: { repositoryId: string; prototypeId: string },
  hosted: boolean,
  exports: boolean,
) {
  const filter = shareableBuildFilter(input, hosted)
  const candidates = await database.build.findMany({
    where: {
      ...filter,
      ...(exports
        ? {
            privatePreviewState: "ready",
            githubWorkflowRunId: { gt: 0n },
            prototype: {
              ...filter.prototype,
              repository: { ...filter.prototype.repository, githubRepositoryId: { gt: 0n } },
            },
          }
        : {}),
    },
    orderBy: { number: "desc" },
    select: {
      number: true,
      githubWorkflowRunId: true,
      prototype: {
        select: { branchName: true, repository: { select: { defaultBranch: true } } },
      },
    },
  })
  const builds = candidates.filter(
    ({ prototype }) => prototype.branchName !== prototype.repository.defaultBranch,
  )
  if (!exports || builds.length === 0) return builds.map(({ number }) => number)

  // The private preview address must resolve to exactly one Build in this repository.
  const runs = await database.build.groupBy({
    by: ["githubWorkflowRunId"],
    where: {
      prototype: { repositoryId: input.repositoryId },
      githubWorkflowRunId: {
        in: builds.flatMap(({ githubWorkflowRunId }) => githubWorkflowRunId ?? []),
      },
    },
    _count: { _all: true },
    having: { githubWorkflowRunId: { _count: { equals: 1 } } },
  })
  const unique = new Set(runs.map(({ githubWorkflowRunId }) => githubWorkflowRunId))
  return builds
    .filter(({ githubWorkflowRunId }) => unique.has(githubWorkflowRunId))
    .map(({ number }) => number)
}
