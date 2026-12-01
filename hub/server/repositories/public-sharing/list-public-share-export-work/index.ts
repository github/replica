import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** Lists export links whose storage does not yet match their saved state. */
export function listPublicShareExportWork(database: PrismaClient, now: Date, take: number) {
  return database.shareLink.findMany({
    where: {
      backend: "export",
      filesDeletedAt: null,
      OR: [
        { exportState: "revoking" },
        { exportState: "pending", revokedAt: null, expiresAt: { gt: now } },
        {
          exportState: "active",
          revokedAt: null,
          expiresAt: { gt: now },
          writtenPolicyRevision: { lt: database.shareLink.fields.policyRevision },
        },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take,
    select: { id: true },
  })
}
