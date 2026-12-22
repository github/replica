import type { Prisma } from "../../../generated/prisma/client.ts"
import { eligibleReviewPrototype } from "../collaboration-queries/index.ts"
import { readableReviewThread } from "../review-thread-visibility/index.ts"

/**
 * Lists a page of live root comments on a repository's reviewable prototypes, newest first, using
 * keyset pagination so new threads never shift or repeat a page.
 */
export function listReviewThreadSummaries(
  database: Prisma.TransactionClient,
  repository: { id: string; defaultBranch: string },
  input: {
    resolution: "all" | "unresolved" | "resolved"
    from?: Date
    to?: Date
    after?: { createdAt: Date; publicId: number }
    take: number
  },
) {
  const { after, from, to } = input
  return database.reviewComment.findMany({
    where: {
      rootId: null,
      deletedAt: null,
      createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) },
      thread: {
        repositoryId: repository.id,
        repository: { removedAt: null },
        prototype: eligibleReviewPrototype(repository),
        AND: [readableReviewThread()],
        ...(input.resolution === "all"
          ? {}
          : { resolvedAt: input.resolution === "resolved" ? { not: null } : null }),
      },
      ...(after
        ? {
            OR: [
              { createdAt: { lt: after.createdAt } },
              { createdAt: after.createdAt, publicId: { lt: after.publicId } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { publicId: "desc" }],
    take: input.take,
    select: {
      publicId: true,
      body: true,
      authorLogin: true,
      createdAt: true,
      editedAt: true,
      thread: {
        select: {
          anchor: true,
          resolvedAt: true,
          build: { select: { number: true } },
          prototype: { select: { id: true, canvasId: true, name: true, branchName: true } },
        },
      },
      _count: { select: { replies: { where: { deletedAt: null } } } },
    },
  })
}
