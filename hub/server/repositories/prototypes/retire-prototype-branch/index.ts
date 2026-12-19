import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Retires one prototype after Hub deleted its branch. Builds, reviews, and share records stay
 * attached; listings and new imports skip retired branches. Treat a deletion webhook that
 * already retired the same identity as success, but do not retire a newer active revision.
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
  if (!repository) return "conflict"
  const identity = {
    id: input.prototypeId,
    repositoryId: repository.id,
    branchName: input.branchName,
  }
  const { count } = await database.prototype.updateMany({
    where: {
      ...identity,
      branchDeletedAt: null,
      ...(input.expectedBranchPresenceRevision === undefined
        ? {}
        : { branchPresenceRevision: input.expectedBranchPresenceRevision }),
    },
    data: { branchDeletedAt: new Date(), branchPresenceRevision: { increment: 1 } },
  })
  if (count === 1) {
    // Force older serializable import snapshots to retry, as webhook retirement does.
    await database.repository.update({
      where: { id: repository.id },
      data: { updatedAt: new Date() },
    })
    return "retired"
  }
  const retired = await database.prototype.findFirst({
    where: { ...identity, branchDeletedAt: { not: null } },
    select: { id: true },
  })
  return retired ? "already-retired" : "conflict"
}
