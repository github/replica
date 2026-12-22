import type { Prisma } from "../../../generated/prisma/client.ts"

/** A root comment whose undoable deletion hides its whole thread. */
export const hiddenReviewRoot = {
  rootId: null,
  deletedAt: { not: null },
  undoExpiresAt: { not: null },
} satisfies Prisma.ReviewCommentWhereInput

/** Threads every reader with access can see. */
export function readableReviewThread(): Prisma.ReviewThreadWhereInput {
  return { comments: { none: hiddenReviewRoot } }
}

/** Readable threads, plus deleted threads their root author can still restore. */
export function viewableReviewThread(viewerId: string, now: Date): Prisma.ReviewThreadWhereInput {
  return {
    OR: [
      readableReviewThread(),
      {
        comments: {
          some: { ...hiddenReviewRoot, authorId: viewerId, undoExpiresAt: { gt: now } },
        },
      },
    ],
  }
}
