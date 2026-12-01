import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Revokes export links whose prototype can no longer be shared: its branch was deleted, it became
 * a replica, or its repository was removed. Legacy links stop through their serving checks, but
 * the reader only sees policy.json, so these links need a revoked policy too.
 */
export function revokeRetiredExportLinks(database: PrismaClient, revokedAt: Date) {
  return database.shareLink.updateMany({
    where: {
      backend: "export",
      revokedAt: null,
      expiresAt: { gt: revokedAt },
      filesDeletedAt: null,
      prototype: {
        OR: [
          { branchDeletedAt: { not: null } },
          { replica: true },
          { repository: { removedAt: { not: null } } },
        ],
      },
    },
    data: { revokedAt },
  })
}
