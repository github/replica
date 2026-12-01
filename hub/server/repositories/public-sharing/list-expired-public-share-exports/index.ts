import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** Lists export links whose copied files can be deleted: revoked, failed or expired before endedBefore. */
export function listExpiredPublicShareExports(
  database: PrismaClient,
  endedBefore: Date,
  take: number,
) {
  return database.shareLink.findMany({
    where: {
      backend: "export",
      filesDeletedAt: null,
      OR: [
        { exportState: "revoked", revokedAt: { lte: endedBefore } },
        { exportState: "failed", revokedAt: null, updatedAt: { lte: endedBefore } },
        {
          exportState: { in: ["pending", "active", "failed"] },
          revokedAt: null,
          expiresAt: { lte: endedBefore },
        },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take,
    select: { id: true },
  })
}
