import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

export function findPublicShareExport(
  database: PrismaClient | Prisma.TransactionClient,
  id: string,
) {
  return database.shareLink.findUnique({
    where: { id },
    select: {
      id: true,
      publicId: true,
      backend: true,
      exportState: true,
      passwordHash: true,
      policyRevision: true,
      filesDeletedAt: true,
      expiresAt: true,
      revokedAt: true,
      build: {
        select: {
          id: true,
          distDigest: true,
          githubWorkflowRunId: true,
          artifacts: {
            where: { kind: { in: ["dist", "manifest"] } },
            orderBy: { path: "asc" },
            select: { kind: true, path: true, storageKey: true, byteLength: true },
          },
          prototype: {
            select: {
              startPage: true,
              replica: true,
              branchName: true,
              branchDeletedAt: true,
              repository: {
                select: { githubRepositoryId: true, removedAt: true, defaultBranch: true },
              },
            },
          },
        },
      },
    },
  })
}
