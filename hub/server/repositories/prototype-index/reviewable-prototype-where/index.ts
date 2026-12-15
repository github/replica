import type { Prisma } from "../../../generated/prisma/client.ts"
import {
  branchExclusionProposalBranchPrefix,
  workflowInstallBranch,
} from "../../../utils/is-hub-generated-branch/index.ts"

/** Prisma eligibility rule for a visible, registered prototype. */
export function reviewablePrototypeWhere(repository: {
  id: string
  defaultBranch: string
}): Prisma.PrototypeWhereInput {
  return {
    repositoryId: repository.id,
    registeredAt: { not: null },
    branchDeletedAt: null,
    replica: false,
    branchName: {
      notIn: [repository.defaultBranch, workflowInstallBranch],
      not: { startsWith: branchExclusionProposalBranchPrefix },
    },
  }
}
