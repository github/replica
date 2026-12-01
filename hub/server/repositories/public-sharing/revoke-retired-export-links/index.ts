import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Revokes active export links whose prototype can no longer be shared: its branch was deleted or
 * became the default branch, it became a replica, or its repository was removed. Legacy links
 * stop through their serving checks, but the reader only sees policy.json, so these links need a
 * revoked policy too.
 */
export async function revokeRetiredExportLinks(database: PrismaClient, revokedAt: Date) {
  // Prisma cannot compare a prototype's branch with its repository's default branch in a filter,
  // so active links are read and checked here.
  const links = await database.shareLink.findMany({
    where: {
      backend: "export",
      revokedAt: null,
      expiresAt: { gt: revokedAt },
      filesDeletedAt: null,
    },
    select: {
      id: true,
      prototype: {
        select: {
          branchName: true,
          branchDeletedAt: true,
          replica: true,
          repository: { select: { defaultBranch: true, removedAt: true } },
        },
      },
    },
  })
  const retired = links
    .filter(
      ({ prototype }) =>
        prototype.branchDeletedAt ||
        prototype.replica ||
        prototype.repository.removedAt ||
        prototype.branchName === prototype.repository.defaultBranch,
    )
    .map(({ id }) => id)
  if (retired.length === 0) return 0
  const { count } = await database.shareLink.updateMany({
    where: { id: { in: retired }, revokedAt: null },
    data: { revokedAt, exportState: "revoking", policyRevision: { increment: 1 } },
  })
  return count
}
