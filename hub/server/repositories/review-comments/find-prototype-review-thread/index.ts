import type { Prisma } from "../../../generated/prisma/client.ts"
import { collaborationInclude, eligibleReviewPrototype } from "../collaboration-queries/index.ts"
import { readableReviewThread } from "../review-thread-visibility/index.ts"

/** Finds one review thread by its root comment's public ID on a reviewable prototype. */
export function findPrototypeReviewThread(
  database: Prisma.TransactionClient,
  repository: { id: string; defaultBranch: string },
  prototypeId: string,
  threadId: number,
  viewerId: string,
) {
  return database.reviewThread.findFirst({
    where: {
      repositoryId: repository.id,
      repository: { removedAt: null },
      prototype: eligibleReviewPrototype(repository, prototypeId),
      comments: { some: { rootId: null, publicId: threadId } },
      AND: [readableReviewThread()],
    },
    include: collaborationInclude(viewerId),
  })
}
