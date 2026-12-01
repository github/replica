import type { Prisma } from "../../../generated/prisma/client.ts"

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
    branchName: { notIn: [repository.defaultBranch, "replica/install-workflow"] },
  }
}
