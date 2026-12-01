import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listLearningActivityDays } from "../../../repositories/learning-activity-days/list-learning-activity-days"
import { failScheduledLearningRunEnqueue } from "../../../repositories/learning-runs/fail-scheduled-learning-run-enqueue"
import { finishLearningRun } from "../../../repositories/learning-runs/finish-learning-run"
import { recordFinishedLearningRun } from "."

describe("recordFinishedLearningRun()", () => {
  it("keeps daily counts after run details expire without counting retries twice", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/activity", defaultBranch: "main" },
    })
    const repositoryId = repository.id
    const startedAt = new Date("2026-12-31T23:30:00Z")
    const finishedAt = new Date("2027-01-01T00:10:00Z")
    const review = await prisma.learningRun.create({
      data: {
        repositoryId,
        state: "RUNNING",
        startedAt,
        commentsConsidered: 5,
        commentsLabeled: 3,
      },
    })
    await recordFinishedLearningRun(prisma, review.id, (transaction) =>
      finishLearningRun(transaction, review.id, {
        state: "SUCCEEDED",
        reviewCommentsImported: true,
        suggestions: 1,
        suggestionsRemaining: 0,
        finishedAt,
      }),
    )
    const notes = await prisma.learningRun.create({
      data: { repositoryId, state: "RUNNING", reviewCommentsDue: false, startedAt },
    })
    function finishNotes() {
      return recordFinishedLearningRun(prisma, notes.id, async (transaction) => {
        await transaction.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tokyo'`
        return finishLearningRun(transaction, notes.id, {
          state: "SUCCEEDED",
          reviewCommentsImported: false,
          suggestions: 2,
          suggestionsRemaining: 0,
          finishedAt,
        })
      })
    }
    await Promise.all([finishNotes(), finishNotes()])
    const queued = await prisma.learningRun.create({
      data: { repositoryId, scheduled: true, createdAt: startedAt },
    })
    await recordFinishedLearningRun(prisma, queued.id, (transaction) =>
      failScheduledLearningRunEnqueue(transaction, queued.id, finishedAt),
    )
    await prisma.learningRun.deleteMany({ where: { repositoryId } })

    await expect(
      prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SET LOCAL TIME ZONE 'America/Los_Angeles'`
        return listLearningActivityDays(
          transaction,
          repositoryId,
          new Date("2026-01-01"),
          new Date("2026-12-31"),
        )
      }),
    ).resolves.toEqual([
      { date: "2026-12-31", runs: 3, commentsAnalyzed: 5, commentsTagged: 3, suggestions: 3 },
    ])
    await expect(
      listLearningActivityDays(
        prisma,
        repositoryId,
        new Date("2027-01-01"),
        new Date("2027-12-31"),
      ),
    ).resolves.toEqual([])
  })
})
