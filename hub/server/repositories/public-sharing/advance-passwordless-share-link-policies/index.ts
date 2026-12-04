import { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Advances the policy revision of every live export link without a password, so workers rewrite
 * its policy under the current password requirement. Returns the links to write.
 */
export function advancePasswordlessShareLinkPolicies(
  database: Prisma.TransactionClient,
  now: Date,
) {
  return database.shareLink.updateManyAndReturn({
    where: {
      backend: "export",
      passwordHash: { equals: Prisma.DbNull },
      revokedAt: null,
      expiresAt: { gt: now },
      exportState: { in: ["pending", "active"] },
    },
    data: { policyRevision: { increment: 1 } },
    select: { id: true },
  })
}
