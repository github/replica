import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { requestReviewFeedbackScores } from "."

describe("requestReviewFeedbackScores()", () => {
  it("asks once for a score of each Build whose day of review feedback is over", async () => {
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        nameWithOwner: "octo/waiting",
        evaluationSetting: { create: { enabled: true, evaluationGrantId: "evaluation" } },
      },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    const now = new Date("2026-12-05T10:00:00Z")
    await prisma.learningReviewFeedback.createMany({
      data: [
        {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          commitSha: "a".repeat(40),
          dueAt: now,
        },
        {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          commitSha: "b".repeat(40),
          dueAt: new Date("2026-12-05T10:00:01Z"),
        },
      ],
    })

    await requestReviewFeedbackScores(prisma, now)
    await requestReviewFeedbackScores(prisma, now)

    expect(
      await prisma.learningScoreRequest.findMany({
        where: { repositoryId: repository.id },
        select: { commitSha: true, revision: true },
      }),
    ).toEqual([{ commitSha: "a".repeat(40), revision: 0 }])
  })
})
