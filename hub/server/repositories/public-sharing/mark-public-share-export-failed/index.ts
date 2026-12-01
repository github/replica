import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Fails a pending export. The new revision makes the next policy write a revoked one, which also
 * replaces any active policy an in-flight writer lands.
 */
export async function markPublicShareExportFailed(database: PrismaClient, id: string) {
  const { count } = await database.shareLink.updateMany({
    where: { id, backend: "export", exportState: "pending", revokedAt: null },
    data: { exportState: "failed", policyRevision: { increment: 1 } },
  })
  return count === 1
}
