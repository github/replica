import pg from "pg"
import { describe, expect, it } from "vitest"

import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { waitForBlockedQuery } from "../../../../test/database/wait-for-blocked-query"
import { prisma } from "../../../integrations/prisma"
import { recordLearningScoreRequest } from "../record-learning-score-request"
import { deleteExpiredLearningScoreRequests } from "."

describe("deleteExpiredLearningScoreRequests()", () => {
  it("expires old requests unless their own repository built that commit successfully", async () => {
    const built = "a".repeat(40)
    const failed = "b".repeat(40)
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/scored", defaultBranch: "main" },
    })
    const other = await prisma.repository.create({
      data: { nameWithOwner: "team/other", defaultBranch: "main" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "empty-state", name: "Empty state" },
    })
    await prisma.build.createMany({
      data: [
        { prototypeId: prototype.id, number: 1, state: "successful", commitSha: built },
        { prototypeId: prototype.id, number: 2, state: "failed", commitSha: failed },
      ],
    })
    const lastReport = new Date("2026-11-01T00:00:00Z")
    const timestamps = { createdAt: lastReport, updatedAt: lastReport }
    await prisma.learningScoreRequest.createMany({
      data: [
        { repositoryId: repository.id, commitSha: built, ...timestamps },
        { repositoryId: repository.id, commitSha: failed, revision: 1, ...timestamps },
        { repositoryId: other.id, commitSha: built, ...timestamps },
      ],
    })

    await deleteExpiredLearningScoreRequests(prisma, new Date("2026-12-01T00:00:00Z"))

    const remaining = await prisma.learningScoreRequest.findMany({
      select: { repositoryId: true, commitSha: true },
    })
    expect(remaining).toEqual([{ repositoryId: repository.id, commitSha: built }])
  })

  it("keeps a late Build and restarts the waiting period for a concurrent repeat report", async () => {
    const { id: repositoryId } = await prisma.repository.create({
      data: { nameWithOwner: "team/scored", defaultBranch: "main" },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId, branchName: "empty-state" },
    })
    const built = "a".repeat(40)
    const reported = "b".repeat(40)
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60_000)
    const lastReport = new Date(cutoff.getTime() - 1)
    await prisma.learningScoreRequest.createMany({
      data: [built, reported].map((commitSha) => ({
        repositoryId,
        commitSha,
        createdAt: lastReport,
        updatedAt: lastReport,
      })),
    })

    const inspector = new pg.Client({ connectionString: getDatabaseUrl() })
    await inspector.connect()
    let cleanup: Promise<unknown> | undefined
    try {
      await prisma.$transaction(async (writer) => {
        // Let cleanup read the old state, but hold its deletion until both writes commit.
        await writer.$executeRaw`LOCK TABLE learning_score_requests IN SHARE MODE`
        const [backend] = await writer.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
        await recordLearningScoreRequest(writer, { repositoryId, commitSha: reported })
        await writer.build.create({
          data: { prototypeId: prototype.id, number: 1, state: "successful", commitSha: built },
        })
        cleanup = Promise.resolve(deleteExpiredLearningScoreRequests(prisma, cutoff))
        await waitForBlockedQuery(inspector, backend!.pid, "learning_score_requests")
      })
      await cleanup
    } finally {
      await Promise.allSettled(cleanup ? [cleanup] : [])
      await inspector.end()
    }

    // The next sweep must still use the renewed waiting period.
    await deleteExpiredLearningScoreRequests(prisma, cutoff)
    const remaining = await prisma.learningScoreRequest.findMany({
      select: { commitSha: true, revision: true },
      orderBy: { commitSha: "asc" },
    })
    expect(remaining).toEqual([
      { commitSha: built, revision: 0 },
      { commitSha: reported, revision: 1 },
    ])
  })
})
