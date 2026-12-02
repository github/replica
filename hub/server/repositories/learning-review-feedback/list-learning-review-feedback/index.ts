import type { PrismaClient } from "../../../generated/prisma/client.ts"

/** The prototypes whose review feedback on a commit is ready to be scored. */
export function listLearningReviewFeedback(
  database: Pick<PrismaClient, "learningReviewFeedback">,
  input: { repositoryId: string; commitSha: string },
) {
  return database.learningReviewFeedback.findMany({
    where: { ...input, scoreRequestedAt: { not: null } },
    orderBy: { id: "asc" },
    select: { prototypeId: true },
  })
}
