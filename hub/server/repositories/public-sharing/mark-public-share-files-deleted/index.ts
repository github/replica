import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Records that a share's objects are gone. A revocation that was never confirmed is complete now,
 * because nothing remains to serve.
 */
export async function markPublicShareFilesDeleted(
  database: PrismaClient,
  input: { id: string; deletedAt: Date },
) {
  return database.$transaction(async (transaction) => {
    const { count } = await transaction.shareLink.updateMany({
      where: { id: input.id, backend: "export", filesDeletedAt: null },
      data: { filesDeletedAt: input.deletedAt },
    })
    await transaction.shareLink.updateMany({
      where: { id: input.id, backend: "export", exportState: "revoking" },
      data: { exportState: "revoked" },
    })
    return count === 1
  })
}
