import type { Prisma } from "../../generated/prisma/client.ts"
import {
  branchExclusionProposalBranchPrefix,
  workflowInstallBranch,
} from "../is-hub-generated-branch/index.ts"

export function shareableBuildFilter(
  input: { repositoryId: string; prototypeId: string },
  hosted: boolean,
) {
  return {
    prototypeId: input.prototypeId,
    state: "successful",
    artifacts: { some: { path: "dist/index.html", ...(hosted ? { kind: "dist" } : {}) } },
    prototype: {
      repositoryId: input.repositoryId,
      replica: false,
      branchDeletedAt: null,
      branchName: {
        notIn: [workflowInstallBranch],
        not: { startsWith: branchExclusionProposalBranchPrefix },
      },
      repository: {
        ...(hosted
          ? { githubRepositoryId: { not: null }, localPath: null }
          : { localPath: { not: null } }),
        removedAt: null,
      },
    },
  } satisfies Prisma.BuildWhereInput
}
