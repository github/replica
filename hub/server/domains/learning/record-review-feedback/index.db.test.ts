import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { recordReviewFeedback } from "."

describe("recordReviewFeedback()", () => {
  it("waits a day from the first feedback on each Build, counting replies toward the newest Build", async () => {
    const repository = await prisma.repository.create({
      data: {
        defaultBranch: "main",
        githubRepositoryId: 41n,
        nameWithOwner: "octo/feedback",
        evaluationSetting: { create: { enabled: true, evaluationGrantId: "evaluation" } },
        learningSetting: { create: { reviewCommentGrantId: "review" } },
      },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    const first = await prisma.build.create({
      data: {
        prototypeId: prototype.id,
        number: 1,
        state: "successful",
        commitSha: "1".repeat(40),
        workflowCreatedAt: new Date("2026-12-01T00:00:00Z"),
      },
    })
    const latest = await prisma.build.create({
      data: {
        prototypeId: prototype.id,
        number: 2,
        state: "successful",
        commitSha: "2".repeat(40),
        workflowCreatedAt: new Date("2026-12-03T00:00:00Z"),
      },
    })
    const reviewer = await prisma.user.create({ data: {} })
    async function createThread(buildId: string) {
      return prisma.reviewThread.create({
        data: {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildId,
          anchor: { kind: "area", route: { pathname: "/" } },
          comments: {
            create: { authorId: reviewer.id, authorLogin: "reviewer", body: "Label the field." },
          },
        },
      })
    }
    const onFirstBuild = await createThread(first.id)
    const onLatestBuild = await createThread(latest.id)

    await recordReviewFeedback(prisma, {
      threadId: onFirstBuild.id,
      reply: true,
      givenAt: new Date("2026-12-04T10:00:00Z"),
    })
    await recordReviewFeedback(prisma, {
      threadId: onLatestBuild.id,
      reply: false,
      givenAt: new Date("2026-12-04T12:00:00Z"),
    })
    await recordReviewFeedback(prisma, {
      threadId: onFirstBuild.id,
      reply: false,
      givenAt: new Date("2026-12-04T14:00:00Z"),
    })

    expect(
      await prisma.learningReviewFeedback.findMany({
        where: { repositoryId: repository.id },
        orderBy: { commitSha: "asc" },
        select: { prototypeId: true, commitSha: true, dueAt: true, scoreRequestedAt: true },
      }),
    ).toEqual([
      {
        prototypeId: prototype.id,
        commitSha: "1".repeat(40),
        dueAt: new Date("2026-12-05T14:00:00Z"),
        scoreRequestedAt: null,
      },
      {
        prototypeId: prototype.id,
        commitSha: "2".repeat(40),
        dueAt: new Date("2026-12-05T10:00:00Z"),
        scoreRequestedAt: null,
      },
    ])
  })

  it("ignores feedback until evaluation and review comment consent are both on", async () => {
    const repository = await prisma.repository.create({
      data: { defaultBranch: "main", githubRepositoryId: 42n, nameWithOwner: "octo/private" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    const build = await prisma.build.create({
      data: {
        prototypeId: prototype.id,
        number: 1,
        state: "successful",
        commitSha: "1".repeat(40),
      },
    })
    const reviewer = await prisma.user.create({ data: {} })
    const thread = await prisma.reviewThread.create({
      data: {
        repositoryId: repository.id,
        prototypeId: prototype.id,
        buildId: build.id,
        anchor: { kind: "area", route: { pathname: "/" } },
        comments: {
          create: { authorId: reviewer.id, authorLogin: "reviewer", body: "Label the field." },
        },
      },
    })
    const feedback = { threadId: thread.id, reply: false, givenAt: new Date() }

    async function recordedAfterFeedback() {
      await recordReviewFeedback(prisma, feedback)
      return prisma.learningReviewFeedback.count({ where: { repositoryId: repository.id } })
    }

    await prisma.repositoryEvaluationSetting.create({
      data: { repositoryId: repository.id, enabled: true, evaluationGrantId: "evaluation" },
    })
    const withoutConsent = await recordedAfterFeedback()
    await prisma.repositoryEvaluationSetting.update({
      where: { repositoryId: repository.id },
      data: { enabled: false },
    })
    await prisma.repositoryLearningSetting.create({
      data: { repositoryId: repository.id, reviewCommentGrantId: "review" },
    })
    const withoutEvaluation = await recordedAfterFeedback()
    await prisma.repositoryEvaluationSetting.update({
      where: { repositoryId: repository.id },
      data: { enabled: true },
    })

    expect([withoutConsent, withoutEvaluation, await recordedAfterFeedback()]).toEqual([0, 0, 1])
  })
})
