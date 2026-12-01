import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Fails exports still pending after `createdBefore`. Like any failure, this advances the policy
 * revision, so an in-flight worker's active policy is replaced with a revoked one and the worker
 * can no longer confirm it.
 */
export function failStalePublicShareExports(database: PrismaClient, createdBefore: Date) {
  return database.shareLink.updateMany({
    where: {
      backend: "export",
      exportState: "pending",
      revokedAt: null,
      filesDeletedAt: null,
      createdAt: { lte: createdBefore },
    },
    data: { exportState: "failed", policyRevision: { increment: 1 } },
  })
}
