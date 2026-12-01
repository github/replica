import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function markPublicShareExportFailed(database: PrismaClient, id: string) {
  const { count } = await database.shareLink.updateMany({
    where: { id, backend: "export", exportState: "pending", revokedAt: null },
    data: { exportState: "failed" },
  })
  return count === 1
}
