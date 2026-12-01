import type { PrismaClient } from "../../../generated/prisma/client.ts"

export function failStalePublicShareExports(database: PrismaClient, createdBefore: Date) {
  return database.shareLink.updateMany({
    where: {
      backend: "export",
      exportState: "pending",
      revokedAt: null,
      filesDeletedAt: null,
      createdAt: { lte: createdBefore },
    },
    data: { exportState: "failed" },
  })
}
