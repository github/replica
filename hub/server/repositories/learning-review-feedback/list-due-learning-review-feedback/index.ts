import type { PrismaClient } from "../../../generated/prisma/client.ts"

/**
 * Lists review feedback whose wait is over and whose score hasn't been asked for yet, in
 * repositories that are still connected and can be evaluated.
 */
export function listDueLearningReviewFeedback(
  database: Pick<PrismaClient, "learningReviewFeedback">,
  input: { now: Date; limit?: number },
) {
  return database.learningReviewFeedback.findMany({
    where: {
      dueAt: { lte: input.now },
      scoreRequestedAt: null,
      repository: {
        removedAt: null,
        evaluationSetting: { enabled: true, evaluationGrantId: { not: null } },
      },
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: input.limit ?? 100,
    select: { id: true, repositoryId: true, commitSha: true },
  })
}
