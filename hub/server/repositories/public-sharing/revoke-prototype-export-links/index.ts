import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Revokes one prototype's live export links so their revoked policy can be published, and returns
 * their IDs. Expired links already stop at the reader through their policy's deadline.
 */
export async function revokePrototypeExportLinks(
  database: Prisma.TransactionClient,
  prototypeId: string,
  revokedAt: Date,
) {
  const where = {
    prototypeId,
    backend: "export" as const,
    revokedAt: null,
    expiresAt: { gt: revokedAt },
    filesDeletedAt: null,
  }
  const links = await database.shareLink.findMany({ where, select: { id: true } })
  if (links.length === 0) return []
  const ids = links.map(({ id }) => id)
  await database.shareLink.updateMany({
    where: { ...where, id: { in: ids } },
    data: { revokedAt, exportState: "revoking", policyRevision: { increment: 1 } },
  })
  return ids
}
