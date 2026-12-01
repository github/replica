import type { PrismaClient } from "../../../generated/prisma/client.ts"

export function updateShareLinkExpirations(
  database: PrismaClient,
  updates: Array<{ id: string; expiresAt: Date; backend: "legacy" | "export" }>,
) {
  return database.$transaction(
    updates.map(({ id, expiresAt, backend }) =>
      database.shareLink.updateMany({
        where: { id, expiresAt: { gt: expiresAt } },
        // An export's policy carries the deadline, so a shorter one must be written again.
        data: { expiresAt, ...(backend === "export" ? { policyRevision: { increment: 1 } } : {}) },
      }),
    ),
  )
}
