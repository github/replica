import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Claims due review feedback for its one score request. Returns 0 when it's already
 * claimed or no longer due, such as when a retry moved it later after another sweep
 * listed it.
 */
export async function markLearningReviewFeedbackRequested(
  transaction: Pick<Prisma.TransactionClient, "learningReviewFeedback">,
  input: { id: string; requestedAt: Date },
) {
  const { count } = await transaction.learningReviewFeedback.updateMany({
    where: { id: input.id, scoreRequestedAt: null, dueAt: { lte: input.requestedAt } },
    data: { scoreRequestedAt: input.requestedAt },
  })
  return count
}
