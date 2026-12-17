import type { PrismaClient, Prisma } from "../../../generated/prisma/client.ts"
import { shareableBuildFilter } from "../../../utils/shareable-build-filter/index.ts"

export function findShareableBuild(
  database: PrismaClient | Prisma.TransactionClient,
  input: { repositoryId: string; prototypeId: string; buildNumber: number },
  hosted = false,
) {
  return database.build.findFirst({
    where: {
      ...shareableBuildFilter(input, hosted),
      number: input.buildNumber,
    },
    select: {
      id: true,
      githubWorkflowRunId: true,
      prototype: {
        select: {
          branchName: true,
          startPage: true,
          repository: { select: { defaultBranch: true, githubRepositoryId: true } },
        },
      },
    },
  })
}
