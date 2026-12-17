import type { PrismaClient } from "../../../generated/prisma/client.ts"
import {
  branchExclusionProposalBranchPrefix,
  workflowInstallBranch,
} from "../../../utils/is-hub-generated-branch/index.ts"

export async function findLocalPrototypeManagement(
  database: Pick<PrismaClient, "repository">,
  repositoryId: string,
  source: "local" | "github" = "local",
) {
  const record = await database.repository.findFirst({
    where: {
      id: repositoryId,
      removedAt: null,
      ...(source === "local"
        ? { localPath: { not: null } }
        : { localPath: null, githubRepositoryId: { not: null } }),
    },
    select: {
      id: true,
      nameWithOwner: true,
      defaultBranch: true,
      prototypes: {
        where: {
          branchDeletedAt: null,
          replica: false,
          branchName: {
            notIn: [workflowInstallBranch],
            not: { startsWith: branchExclusionProposalBranchPrefix },
          },
        },
        orderBy: { branchName: "asc" },
        select: {
          id: true,
          branchName: true,
          name: true,
          description: true,
          startPage: true,
          startPageSetAt: true,
          startPageImportError: true,
          registeredAt: true,
        },
      },
    },
  })
  if (!record) return null

  const { prototypes, ...repository } = record
  const branches = prototypes
    .filter(({ branchName }) => branchName !== repository.defaultBranch)
    .map(({ registeredAt, startPageSetAt, ...prototype }) => ({
      registeredAt,
      prototype: {
        ...prototype,
        startPageImported: prototype.startPage !== null && startPageSetAt === null,
      },
    }))
  return {
    repository,
    canManage: true,
    registered: branches
      .filter(({ registeredAt }) => registeredAt !== null)
      .map(({ prototype }) => ({ ...prototype, canEdit: true })),
    candidates: branches
      .filter(({ registeredAt }) => registeredAt === null)
      .map(({ prototype }) => ({
        ...prototype,
        name: prototype.name ?? prototype.branchName,
      })),
  }
}
