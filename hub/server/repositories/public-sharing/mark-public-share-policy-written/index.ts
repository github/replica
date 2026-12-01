import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Records that storage holds the policy for this exact revision. Returns false when the link
 * changed after the policy was read, so the caller writes the newer policy.
 */
export async function markPublicSharePolicyWritten(
  database: PrismaClient | Prisma.TransactionClient,
  input: { id: string; revision: number; state: "active" | "revoked" | "failed" },
) {
  const { count } = await database.shareLink.updateMany({
    where: {
      id: input.id,
      backend: "export",
      policyRevision: input.revision,
      filesDeletedAt: null,
      ...(input.state === "revoked"
        ? { revokedAt: { not: null } }
        : input.state === "failed"
          ? { revokedAt: null, exportState: "failed" }
          : { revokedAt: null, exportState: { in: ["pending", "active"] } }),
    },
    data: {
      ...(input.state === "failed" ? {} : { exportState: input.state }),
      writtenPolicyRevision: input.revision,
    },
  })
  return count === 1
}
