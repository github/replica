import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { markLearningReviewFeedbackRequested } from "."

describe("markLearningReviewFeedbackRequested()", () => {
  it("does not claim feedback a retry moved later", async () => {
    const repository = await prisma.repository.create({
      data: { defaultBranch: "main", nameWithOwner: "octo/retrying" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    const feedback = await prisma.learningReviewFeedback.create({
      data: {
        repositoryId: repository.id,
        prototypeId: prototype.id,
        commitSha: "a".repeat(40),
        dueAt: new Date("2026-12-05T11:00:00Z"),
      },
    })

    const claimed = await markLearningReviewFeedbackRequested(prisma, {
      id: feedback.id,
      requestedAt: new Date("2026-12-05T10:00:00Z"),
    })

    expect(claimed).toBe(0)
  })
})
