import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Moves revoked export links whose storage may still be active to revoking, so recovery writes
 * their revoked policy. Bulk revocations, such as disabling sharing, only set revokedAt.
 */
export function startRevokingShareLinks(
  database: PrismaClient | Prisma.TransactionClient,
  where: Prisma.ShareLinkWhereInput = {},
) {
  return database.shareLink.updateMany({
    where: {
      ...where,
      backend: "export",
      revokedAt: { not: null },
      exportState: { in: ["pending", "active", "failed"] },
      filesDeletedAt: null,
    },
    data: { exportState: "revoking", policyRevision: { increment: 1 } },
  })
}
