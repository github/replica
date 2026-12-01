import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function markPublicShareFilesDeleted(
  database: PrismaClient,
  input: { id: string; deletedAt: Date },
) {
  const { count } = await database.shareLink.updateMany({
    where: {
      id: input.id,
      backend: "export",
      filesDeletedAt: null,
      exportState: { in: ["revoked", "failed", "pending", "active"] },
    },
    data: { filesDeletedAt: input.deletedAt },
  })
  return count === 1
}
