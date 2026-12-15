import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"
import {
  branchExclusionProposalBranchPrefix,
  workflowInstallBranch,
} from "../../../utils/is-hub-generated-branch/index.ts"

export function findHostedSharingPrototype(
  database: PrismaClient | Prisma.TransactionClient,
  input: { repositoryId: string; prototypeId: string },
) {
  return database.prototype.findFirst({
    where: {
      id: input.prototypeId,
      repositoryId: input.repositoryId,
      replica: false,
      branchDeletedAt: null,
      branchName: {
        notIn: [workflowInstallBranch],
        not: { startsWith: branchExclusionProposalBranchPrefix },
      },
      repository: { githubRepositoryId: { not: null }, localPath: null, removedAt: null },
    },
    select: { branchName: true, repository: { select: { defaultBranch: true } } },
  })
}
