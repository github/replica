import type { Prisma } from "../../../generated/prisma/client.ts"

/** Claims due review feedback for its one score request. Returns 0 when already claimed. */
export async function markLearningReviewFeedbackRequested(
  transaction: Pick<Prisma.TransactionClient, "learningReviewFeedback">,
  input: { id: string; requestedAt: Date },
) {
  const { count } = await transaction.learningReviewFeedback.updateMany({
    where: { id: input.id, scoreRequestedAt: null },
    data: { scoreRequestedAt: input.requestedAt },
  })
  return count
}
