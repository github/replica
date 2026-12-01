import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** Moves links to the back of recovery's order after their work is enqueued. */
export function markPublicShareExportsAttempted(
  database: PrismaClient,
  ids: string[],
  attemptedAt: Date,
) {
  return database.shareLink.updateMany({
    where: { id: { in: ids }, backend: "export" },
    data: { exportAttemptedAt: attemptedAt },
  })
}
