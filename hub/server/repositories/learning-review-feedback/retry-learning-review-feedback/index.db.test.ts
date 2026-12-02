import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { retryLearningReviewFeedback } from "."

describe("retryLearningReviewFeedback()", () => {
  it("makes claimed feedback due again in an hour until two days after it was given", async () => {
    const repository = await prisma.repository.create({
      data: { defaultBranch: "main", nameWithOwner: "octo/retried" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    const now = new Date("2026-12-05T10:00:00Z")
    const claimed = {
      repositoryId: repository.id,
      prototypeId: prototype.id,
      scoreRequestedAt: new Date("2026-12-05T09:00:00Z"),
    }
    await prisma.learningReviewFeedback.createMany({
      data: [
        {
          ...claimed,
          commitSha: "a".repeat(40),
          createdAt: new Date("2026-12-04T09:00:00Z"),
          dueAt: new Date("2026-12-05T09:00:00Z"),
        },
        {
          ...claimed,
          commitSha: "b".repeat(40),
          createdAt: new Date("2026-12-03T09:00:00Z"),
          dueAt: new Date("2026-12-04T09:00:00Z"),
        },
      ],
    })

    await retryLearningReviewFeedback(prisma, {
      prototypeId: prototype.id,
      commitSha: "a".repeat(40),
      now,
    })
    await retryLearningReviewFeedback(prisma, {
      prototypeId: prototype.id,
      commitSha: "b".repeat(40),
      now,
    })

    expect(
      await prisma.learningReviewFeedback.findMany({
        where: { prototypeId: prototype.id },
        orderBy: { commitSha: "asc" },
        select: { commitSha: true, dueAt: true, scoreRequestedAt: true },
      }),
    ).toEqual([
      {
        commitSha: "a".repeat(40),
        dueAt: new Date("2026-12-05T11:00:00Z"),
        scoreRequestedAt: null,
      },
      {
        commitSha: "b".repeat(40),
        dueAt: new Date("2026-12-04T09:00:00Z"),
        scoreRequestedAt: new Date("2026-12-05T09:00:00Z"),
      },
    ])
  })
})
