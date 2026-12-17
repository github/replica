import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Retires one prototype after Hub deleted its branch. Builds, reviews, and share records stay
 * attached; listings and new imports skip retired branches. Returns false when the branch was
 * already retired, for example by its deletion webhook.
 */
export async function retirePrototypeBranch(
  database: Prisma.TransactionClient,
  input: {
    repositoryId: string
    prototypeId: string
    branchName: string
    expectedBranchPresenceRevision?: number
  },
) {
  const [repository] = await database.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "repositories"
    WHERE "id" = ${input.repositoryId}::uuid AND "removed_at" IS NULL
    FOR UPDATE
  `
  if (!repository) return false
  // Force older serializable import snapshots to retry, as webhook retirement does.
  await database.repository.update({
    where: { id: repository.id },
    data: { updatedAt: new Date() },
  })
  const { count } = await database.prototype.updateMany({
    where: {
      id: input.prototypeId,
      repositoryId: input.repositoryId,
      branchName: input.branchName,
      branchDeletedAt: null,
      ...(input.expectedBranchPresenceRevision === undefined
        ? {}
        : { branchPresenceRevision: input.expectedBranchPresenceRevision }),
    },
    data: { branchDeletedAt: new Date(), branchPresenceRevision: { increment: 1 } },
  })
  return count === 1
}
