import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { RETRY_DELAY_MS, RETRY_WINDOW_MS } from "./constants.ts"

/**
 * Hands claimed review feedback back to the sweep an hour from now, after its score
 * couldn't read the newest comments. Feedback first given more than two days ago is left
 * alone, so a store that keeps refusing comments stops being asked a day after the score
 * was due.
 */
export async function retryLearningReviewFeedback(
  database: Pick<PrismaClient, "learningReviewFeedback">,
  input: { prototypeId: string; commitSha: string; now: Date },
) {
  const { count } = await database.learningReviewFeedback.updateMany({
    where: {
      prototypeId: input.prototypeId,
      commitSha: input.commitSha,
      scoreRequestedAt: { not: null },
      createdAt: { gt: new Date(input.now.getTime() - RETRY_WINDOW_MS) },
    },
    data: { scoreRequestedAt: null, dueAt: new Date(input.now.getTime() + RETRY_DELAY_MS) },
  })
  return count
}
