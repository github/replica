import { describe, expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { listLearningScoreReviewThreads } from "."

describe("listLearningScoreReviewThreads()", () => {
  it("lists newest first the threads about a Build, with reactions on comments that still exist", async () => {
    const repository = await prisma.repository.create({
      data: { defaultBranch: "main", nameWithOwner: "octo/reviewed" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout" },
    })
    async function createBuild(number: number, state: "successful" | "failed", day: string) {
      return prisma.build.create({
        data: {
          prototypeId: prototype.id,
          number,
          state,
          commitSha: String(number).repeat(40),
          workflowCreatedAt: new Date(`2026-12-${day}T00:00:00Z`),
        },
      })
    }
    const first = await createBuild(1, "successful", "01")
    const previous = await createBuild(2, "successful", "03")
    await createBuild(3, "failed", "04")
    const scored = await createBuild(4, "successful", "05")
    const next = await createBuild(5, "successful", "07")
    const reviewer = await prisma.user.create({ data: {} })
    const teammate = await prisma.user.create({ data: {} })
    async function createThread(buildId: string, createdAt: string, replies: string[] = []) {
      const thread = await prisma.reviewThread.create({
        data: {
          repositoryId: repository.id,
          prototypeId: prototype.id,
          buildId,
          anchor: { kind: "area", route: { pathname: "/" } },
          createdAt: new Date(createdAt),
          comments: {
            create: {
              authorId: reviewer.id,
              authorLogin: "reviewer",
              body: "Label the field.",
              createdAt: new Date(createdAt),
            },
          },
        },
        include: { comments: true },
      })
      const root = thread.comments[0]!
      const replyComments = []
      for (const repliedAt of replies) {
        replyComments.push(
          await prisma.reviewComment.create({
            data: {
              threadId: thread.id,
              rootId: root.id,
              authorId: teammate.id,
              authorLogin: "teammate",
              body: "Agreed.",
              createdAt: new Date(repliedAt),
            },
          }),
        )
      }
      return { root, replies: replyComments }
    }
    const onScored = await createThread(scored.id, "2026-12-05T12:00:00Z", ["2026-12-05T13:00:00Z"])
    const onPrevious = await createThread(previous.id, "2026-12-03T12:00:00Z")
    const answeredWhileScoredWasNewest = await createThread(first.id, "2026-12-01T12:00:00Z", [
      "2026-12-06T00:00:00Z",
    ])
    await createThread(first.id, "2026-12-01T13:00:00Z", [
      "2026-12-02T00:00:00Z",
      "2026-12-08T00:00:00Z",
    ])
    await createThread(next.id, "2026-12-07T12:00:00Z")
    await prisma.reviewReaction.createMany({
      data: [
        { commentId: onScored.root.id, userId: reviewer.id, content: "+1" },
        { commentId: onScored.root.id, userId: teammate.id, content: "+1" },
        { commentId: onScored.replies[0]!.id, userId: reviewer.id, content: "heart" },
      ],
    })
    await prisma.reviewComment.update({
      where: { id: onScored.replies[0]!.id },
      data: { deletedAt: new Date("2026-12-05T14:00:00Z") },
    })

    await expect(
      listLearningScoreReviewThreads(prisma, {
        prototypeId: prototype.id,
        commitSha: scored.commitSha!,
      }),
    ).resolves.toEqual({
      scoredBuildNumber: 4,
      until: "2026-12-07T00:00:00.000Z",
      threads: [
        { id: onScored.root.publicId, reactions: { [onScored.root.publicId]: { "+1": 2 } } },
        { id: onPrevious.root.publicId },
        { id: answeredWhileScoredWasNewest.root.publicId },
      ],
    })
  })
})
