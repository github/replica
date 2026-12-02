import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { listDueLearningReviewFeedback } from "../../../repositories/learning-review-feedback/list-due-learning-review-feedback/index.ts"
import { markLearningReviewFeedbackRequested } from "../../../repositories/learning-review-feedback/mark-learning-review-feedback-requested/index.ts"
import { recordLearningScoreRequest } from "../../../repositories/learning-score-requests/record-learning-score-request/index.ts"

/**
 * Asks once for a score of each commit whose review feedback has waited a day. The claim
 * and the request are saved together, so a crash can't lose one or ask twice.
 */
export async function requestReviewFeedbackScores(
  database: Pick<PrismaClient, "$transaction" | "learningReviewFeedback">,
  now: Date,
) {
  for (const feedback of await listDueLearningReviewFeedback(database, { now })) {
    await database.$transaction(async (transaction) => {
      const claimed = await markLearningReviewFeedbackRequested(transaction, {
        id: feedback.id,
        requestedAt: now,
      })
      if (claimed !== 1) return
      await recordLearningScoreRequest(transaction, {
        repositoryId: feedback.repositoryId,
        commitSha: feedback.commitSha,
      })
    })
  }
}
