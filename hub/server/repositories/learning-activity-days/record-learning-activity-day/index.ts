import type { Prisma } from "../../../generated/prisma/client.ts"

/** Keep the day's totals in the transaction that finishes the run. */
export async function recordLearningActivityDay(
  database: Pick<Prisma.TransactionClient, "$executeRaw" | "learningRun" | "learningActivityDay">,
  runId: string,
) {
  // The pg adapter reads timestamptz clock values as UTC, regardless of their offset.
  await database.$executeRaw`SET LOCAL TIME ZONE 'UTC'`
  const run = await database.learningRun.findUniqueOrThrow({
    where: { id: runId },
    select: {
      repositoryId: true,
      startedAt: true,
      createdAt: true,
      commentsConsidered: true,
      commentsLabeled: true,
      suggestions: true,
    },
  })
  const date = new Date((run.startedAt ?? run.createdAt).toISOString().slice(0, 10))
  const key = { repositoryId: run.repositoryId, date }
  await database.learningActivityDay.upsert({
    where: { repositoryId_date: key },
    create: {
      ...key,
      runs: 1,
      commentsAnalyzed: run.commentsConsidered,
      commentsTagged: run.commentsLabeled,
      suggestions: run.suggestions,
    },
    update: {
      runs: { increment: 1 },
      commentsAnalyzed: { increment: run.commentsConsidered },
      commentsTagged: { increment: run.commentsLabeled },
      suggestions: { increment: run.suggestions },
    },
    select: { id: true },
  })
}
