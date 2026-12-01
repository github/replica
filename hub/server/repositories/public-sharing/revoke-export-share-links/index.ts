import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** Permanently revokes every unrevoked export link, as turning exports off requires. */
export function revokeExportShareLinks(database: PrismaClient, revokedAt: Date) {
  return database.shareLink.updateMany({
    where: { backend: "export", revokedAt: null, filesDeletedAt: null },
    data: { revokedAt, exportState: "revoking", policyRevision: { increment: 1 } },
  })
}
