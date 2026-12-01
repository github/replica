import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Lists export links whose storage does not yet hold their saved policy, revocations and failures
 * first, then least recently attempted first so failing links cannot starve the others.
 */
export async function listPublicShareExportWork(database: PrismaClient, take: number) {
  const unconfirmed = {
    OR: [
      { writtenPolicyRevision: null },
      { writtenPolicyRevision: { lt: database.shareLink.fields.policyRevision } },
    ],
  }
  const order = [{ exportAttemptedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }] as const
  const revocations = await database.shareLink.findMany({
    where: {
      backend: "export",
      filesDeletedAt: null,
      AND: [{ OR: [{ revokedAt: { not: null } }, { exportState: "failed" }] }, unconfirmed],
    },
    orderBy: [...order],
    take,
    select: { id: true },
  })
  const others =
    revocations.length < take
      ? await database.shareLink.findMany({
          where: {
            backend: "export",
            filesDeletedAt: null,
            revokedAt: null,
            exportState: { in: ["pending", "active"] },
            ...unconfirmed,
          },
          orderBy: [...order],
          take: take - revocations.length,
          select: { id: true },
        })
      : []
  return [...revocations, ...others].map(({ id }) => id)
}
