import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listLearningActivityWithLastRuns } from "."

describe("listLearningActivityWithLastRuns()", () => {
  it("shows only the last finished run for a complete repository day", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/design", defaultBranch: "main" },
    })
    const other = await prisma.repository.create({
      data: { nameWithOwner: "other/design", defaultBranch: "main" },
    })
    const user = await prisma.user.create({
      data: { profile: { create: { provider: "github", login: "mona" } } },
    })
    const date = new Date("2026-12-31")
    const counts = { runs: 2, commentsAnalyzed: 4, commentsTagged: 3, suggestions: 1 }
    await prisma.learningActivityDay.create({
      data: { repositoryId: repository.id, date, ...counts },
    })
    const earlier = {
      repositoryId: repository.id,
      state: "SUCCEEDED" as const,
      scheduled: true,
      startedAt: new Date("2026-12-31T12:00:00Z"),
      finishedAt: new Date("2026-12-31T12:30:00Z"),
    }
    const startedAt = new Date("2027-01-01T04:30:00+05:00")
    const latest = await prisma.learningRun.create({
      data: {
        repositoryId: repository.id,
        requestedById: user.id,
        state: "FAILED",
        failureCode: "enqueue_failed",
        failureSummary: "Private enqueue details.",
        createdAt: startedAt,
        finishedAt: new Date("2027-01-01T00:01:00Z"),
      },
    })
    await prisma.learningRun.createMany({
      data: [
        earlier,
        { ...earlier, repositoryId: other.id, startedAt },
        { repositoryId: repository.id, state: "RUNNING", startedAt },
      ],
    })

    function activity() {
      return prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`SET LOCAL TIME ZONE 'Asia/Tokyo'`
        return listLearningActivityWithLastRuns(transaction, repository.id, date, date)
      })
    }
    await expect(activity()).resolves.toEqual([
      {
        date: "2026-12-31",
        ...counts,
        lastRun: {
          state: "failed",
          startedAt: startedAt.toISOString(),
          startedBy: { type: "user", login: "mona" },
        },
      },
    ])

    await prisma.learningRun.delete({ where: { id: latest.id } })
    await expect(activity()).resolves.toEqual([{ date: "2026-12-31", ...counts }])
  })
})
