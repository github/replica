import type { Prisma } from "../../../generated/prisma/client.ts"
import { collaborationInclude, eligibleReviewPrototype } from "../collaboration-queries/index.ts"
import { viewableReviewThread } from "../review-thread-visibility/index.ts"

/** Lists every review thread on a repository's reviewable prototypes, newest first. */
export function listRepositoryReviewThreads(
  database: Prisma.TransactionClient,
  repository: { id: string; defaultBranch: string },
  viewerId: string,
) {
  return database.reviewThread.findMany({
    where: {
      repositoryId: repository.id,
      repository: { removedAt: null },
      prototype: eligibleReviewPrototype(repository),
      AND: [viewableReviewThread(viewerId, new Date())],
    },
    include: {
      ...collaborationInclude(viewerId),
      prototype: { select: { id: true, canvasId: true, name: true, branchName: true } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })
}
