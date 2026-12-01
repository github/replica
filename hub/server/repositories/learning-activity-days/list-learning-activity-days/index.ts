import type { Prisma } from "../../../generated/prisma/client.ts"

/** Return counts that repository members may read after individual runs expire. */
export async function listLearningActivityDays(
  database: Pick<Prisma.TransactionClient, "learningActivityDay">,
  repositoryId: string,
  from: Date,
  through: Date,
) {
  const days = await database.learningActivityDay.findMany({
    where: { repositoryId, date: { gte: from, lte: through } },
    select: {
      date: true,
      runs: true,
      commentsAnalyzed: true,
      commentsTagged: true,
      suggestions: true,
    },
    orderBy: { date: "asc" },
  })
  return days.map(({ date, ...counts }) => ({ date: date.toISOString().slice(0, 10), ...counts }))
}
