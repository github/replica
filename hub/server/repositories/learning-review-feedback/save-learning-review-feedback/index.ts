import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Keeps when one prototype's commit is due for a score after review feedback. Only the
 * first feedback sets the time, so later comments can't keep pushing the score back.
 */
export function saveLearningReviewFeedback(
  transaction: Pick<Prisma.TransactionClient, "learningReviewFeedback">,
  input: { repositoryId: string; prototypeId: string; commitSha: string; dueAt: Date },
) {
  return transaction.learningReviewFeedback.createMany({ data: input, skipDuplicates: true })
}
