import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Lists export links whose copied files can be deleted, in ID order after `afterId`: links revoked,
 * failed or expired before `endedBefore`. A revocation that is not confirmed yet still qualifies,
 * because deleting the policy also stops the link.
 */
export function listExpiredPublicShareExports(
  database: PrismaClient,
  input: { endedBefore: Date; afterId?: string; take: number },
) {
  return database.shareLink.findMany({
    where: {
      backend: "export",
      filesDeletedAt: null,
      ...(input.afterId ? { id: { gt: input.afterId } } : {}),
      OR: [
        { revokedAt: { lte: input.endedBefore } },
        { exportState: "failed", revokedAt: null, updatedAt: { lte: input.endedBefore } },
        { revokedAt: null, expiresAt: { lte: input.endedBefore } },
      ],
    },
    orderBy: { id: "asc" },
    take: input.take,
    select: { id: true, publicId: true },
  })
}
