import { randomUUID } from "node:crypto"
import pg from "pg"
import { describe, expect, it } from "vitest"

import { createReviewCommentLearningSource } from "../../../domains/learning/create-review-comment-learning-source"
import { prisma } from "../../../integrations/prisma"
import { finishLearningRun } from "../finish-learning-run"
import { listDueLearningRepositories } from "."

async function createReviewEvidence(input: { repositoryId: string; updatedAt: Date }) {
  const author = await prisma.user.create({ data: {} })
  const prototype = await prisma.prototype.create({
    data: {
      repositoryId: input.repositoryId,
      branchName: `prototype-${randomUUID()}`,
    },
  })
  const build = await prisma.build.create({
    data: {
      prototypeId: prototype.id,
      number: 1,
      state: "successful",
      startedAt: input.updatedAt,
      finishedAt: input.updatedAt,
    },
  })
  return prisma.reviewThread.create({
    data: {
      repositoryId: input.repositoryId,
      prototypeId: prototype.id,
      buildId: build.id,
      anchor: {
        schemaVersion: 1,
        kind: "element",
        route: { pathname: "/", search: "", hash: "" },
        selector: "#content",
        accessibleName: "Content",
        tagName: "main",
        selectedText: "",
        rect: { x: 0, y: 0, width: 100, height: 100 },
        viewport: { width: 1_000, height: 800, scrollX: 0, scrollY: 0 },
        elementOffset: { x: 0, y: 0 },
      },
      createdAt: input.updatedAt,
      updatedAt: input.updatedAt,
      comments: {
        create: {
          authorId: author.id,
          authorLogin: "mona",
          body: "Review evidence",
          createdAt: input.updatedAt,
          updatedAt: input.updatedAt,
        },
      },
    },
  })
}

describe("listDueLearningRepositories()", () => {
  it("orders never and least-recently-run repositories while excluding unavailable and active ones", async () => {
    const neverRunId = "11111111-1111-4111-8111-111111111111"
    const olderRunId = "22222222-2222-4222-8222-222222222222"
    const newerRunId = "33333333-3333-4333-8333-333333333333"
    const removedId = "44444444-4444-4444-8444-444444444444"
    const disconnectedId = "55555555-5555-4555-8555-555555555555"
    const activeId = "66666666-6666-4666-8666-666666666666"
    await prisma.repository.createMany({
      data: [
        {
          id: neverRunId,
          githubRepositoryId: 101,
          nameWithOwner: "team/never",
          defaultBranch: "main",
        },
        {
          id: olderRunId,
          githubRepositoryId: 102,
          nameWithOwner: "team/older",
          defaultBranch: "main",
        },
        {
          id: newerRunId,
          githubRepositoryId: 103,
          nameWithOwner: "team/newer",
          defaultBranch: "main",
        },
        {
          id: removedId,
          githubRepositoryId: 104,
          nameWithOwner: "team/removed",
          defaultBranch: "main",
          removedAt: new Date("2026-11-18T08:00:00Z"),
        },
        {
          id: disconnectedId,
          nameWithOwner: "team/disconnected",
          defaultBranch: "main",
        },
        {
          id: activeId,
          githubRepositoryId: 106,
          nameWithOwner: "team/active",
          defaultBranch: "main",
        },
      ],
    })
    await Promise.all(
      [neverRunId, olderRunId, newerRunId, removedId, disconnectedId, activeId].map(
        (repositoryId) =>
          createReviewEvidence({
            repositoryId,
            updatedAt: new Date("2026-11-18T09:00:00Z"),
          }),
      ),
    )
    await prisma.learningRun.createMany({
      data: [
        {
          repositoryId: olderRunId,
          scheduled: true,
          state: "SUCCEEDED",
          snapshotDigest: `sha256:${"a".repeat(64)}`,
          startedAt: new Date("2026-11-17T07:00:00Z"),
          finishedAt: new Date("2026-11-17T08:00:00Z"),
          createdAt: new Date("2026-11-17T07:00:00Z"),
        },
        {
          repositoryId: newerRunId,
          scheduled: true,
          state: "SUCCEEDED",
          snapshotDigest: `sha256:${"b".repeat(64)}`,
          startedAt: new Date("2026-11-17T09:00:00Z"),
          finishedAt: new Date("2026-11-17T10:00:00Z"),
          createdAt: new Date("2026-11-17T09:00:00Z"),
        },
        {
          repositoryId: activeId,
          scheduled: true,
          state: "RUNNING",
          snapshotDigest: `sha256:${"c".repeat(64)}`,
          startedAt: new Date("2026-11-18T09:30:00Z"),
        },
      ],
    })

    const due = await listDueLearningRepositories(prisma, {
      requireGitHubId: true,
    })

    expect(due.map(({ id }) => id)).toEqual([neverRunId, olderRunId, newerRunId])
  })

  it("uses unfinished work from the latest run even without newer review evidence", async () => {
    const commentsId = randomUUID()
    const suggestionsId = randomUUID()
    const failedAfterSuggestionsId = randomUUID()
    const completeId = randomUUID()
    await prisma.repository.createMany({
      data: [
        { id: commentsId, nameWithOwner: "team/comments", defaultBranch: "main" },
        { id: suggestionsId, nameWithOwner: "team/suggestions", defaultBranch: "main" },
        {
          id: failedAfterSuggestionsId,
          nameWithOwner: "team/failed-after-suggestions",
          defaultBranch: "main",
        },
        { id: completeId, nameWithOwner: "team/complete", defaultBranch: "main" },
      ],
    })
    await prisma.learningRun.createMany({
      data: [
        {
          repositoryId: commentsId,
          state: "FAILED",
          commentsRemaining: 2,
          snapshotDigest: `sha256:${"a".repeat(64)}`,
          failureCode: "failed",
          failureSummary: "Hub could not finish this run.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
        },
        {
          repositoryId: suggestionsId,
          state: "SUCCEEDED",
          suggestionsRemaining: 1,
          snapshotDigest: `sha256:${"b".repeat(64)}`,
          startedAt: new Date("2026-11-18T07:00:00Z"),
          finishedAt: new Date("2026-11-18T08:00:00Z"),
        },
        {
          repositoryId: completeId,
          state: "SUCCEEDED",
          snapshotDigest: `sha256:${"c".repeat(64)}`,
          reviewActivitySnapshot: {},
          startedAt: new Date("2026-11-18T07:00:00Z"),
          finishedAt: new Date("2026-11-18T08:00:00Z"),
        },
        {
          repositoryId: failedAfterSuggestionsId,
          state: "SUCCEEDED",
          suggestionsRemaining: 2,
          snapshotDigest: `sha256:${"d".repeat(64)}`,
          startedAt: new Date("2026-11-17T07:00:00Z"),
          finishedAt: new Date("2026-11-17T08:00:00Z"),
          createdAt: new Date("2026-11-17T07:00:00Z"),
        },
        {
          repositoryId: failedAfterSuggestionsId,
          state: "FAILED",
          snapshotDigest: `sha256:${"e".repeat(64)}`,
          failureCode: "copilot_not_connected",
          failureSummary: "Copilot is not connected.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
          createdAt: new Date("2026-11-18T07:00:00Z"),
        },
      ],
    })

    const due = await listDueLearningRepositories(prisma, {
      requireGitHubId: false,
    })

    expect(new Set(due.map(({ id }) => id))).toEqual(
      new Set([commentsId, suggestionsId, failedAfterSuggestionsId]),
    )
  })

  it("waits for an explicit administrator run after automatic consent failures", async () => {
    const grantRequiredId = randomUUID()
    const grantInactiveId = randomUUID()
    const supersededId = randomUUID()
    const otherFailureId = randomUUID()
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    await prisma.repository.createMany({
      data: [
        { id: grantRequiredId, nameWithOwner: "team/grant-required", defaultBranch: "main" },
        { id: grantInactiveId, nameWithOwner: "team/grant-inactive", defaultBranch: "main" },
        { id: supersededId, nameWithOwner: "team/superseded", defaultBranch: "main" },
        { id: otherFailureId, nameWithOwner: "team/other-failure", defaultBranch: "main" },
      ],
    })
    await Promise.all(
      [grantRequiredId, grantInactiveId, supersededId, otherFailureId].map((repositoryId) =>
        createReviewEvidence({
          repositoryId,
          updatedAt: new Date("2026-11-18T09:00:00Z"),
        }),
      ),
    )
    await prisma.learningRun.createMany({
      data: [
        {
          repositoryId: grantRequiredId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"a".repeat(64)}`,
          failureCode: "grant_required",
          failureSummary: "An administrator must request this run.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
          createdAt: new Date("2026-11-18T07:00:00Z"),
        },
        {
          repositoryId: grantInactiveId,
          requestedById: user.id,
          requestedByMembershipId: membership.id,
          state: "FAILED",
          snapshotDigest: `sha256:${"b".repeat(64)}`,
          failureCode: "failed",
          failureSummary: "An earlier explicit run failed.",
          finishedAt: new Date("2026-11-17T08:00:00Z"),
          createdAt: new Date("2026-11-17T07:00:00Z"),
        },
        {
          repositoryId: grantInactiveId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"c".repeat(64)}`,
          failureCode: "grant_inactive",
          failureSummary: "Consent ended.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
          createdAt: new Date("2026-11-18T07:00:00Z"),
        },
        {
          repositoryId: supersededId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"d".repeat(64)}`,
          failureCode: "grant_required",
          failureSummary: "An administrator must request this run.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
          createdAt: new Date("2026-11-18T07:00:00Z"),
        },
        {
          repositoryId: supersededId,
          requestedById: user.id,
          requestedByMembershipId: membership.id,
          state: "FAILED",
          snapshotDigest: `sha256:${"e".repeat(64)}`,
          failureCode: "failed",
          failureSummary: "The explicit run failed later.",
          finishedAt: new Date("2026-11-18T10:00:00Z"),
          createdAt: new Date("2026-11-18T09:00:00Z"),
        },
        {
          repositoryId: otherFailureId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"f".repeat(64)}`,
          failureCode: "failed",
          failureSummary: "A retryable failure.",
          finishedAt: new Date("2026-11-18T08:00:00Z"),
          createdAt: new Date("2026-11-18T07:00:00Z"),
        },
      ],
    })

    const due = await listDueLearningRepositories(prisma, {
      requireGitHubId: false,
    })

    expect(new Set(due.map(({ id }) => id))).toEqual(new Set([supersededId, otherFailureId]))
  })

  it("requires enabled deployment consent recorded after the latest automatic consent failure", async () => {
    const consentedId = randomUUID()
    const staleConsentId = randomUUID()
    const sameTimeConsentId = randomUUID()
    const membershipUser = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({
      data: { userId: membershipUser.id },
    })
    const consentAt = new Date("2026-11-18T10:00:00Z")
    await prisma.copilotConnection.create({
      data: {
        connectedByMembershipId: membership.id,
        credentialProvider: "environment_token",
        credentialDigest: "a".repeat(64),
        verifiedAt: consentAt,
        reviewCommentConsentAt: consentAt,
      },
    })
    await prisma.repository.createMany({
      data: [
        { id: consentedId, nameWithOwner: "team/consented", defaultBranch: "main" },
        { id: staleConsentId, nameWithOwner: "team/stale-consent", defaultBranch: "main" },
        { id: sameTimeConsentId, nameWithOwner: "team/same-time-consent", defaultBranch: "main" },
      ],
    })
    await Promise.all(
      [consentedId, staleConsentId, sameTimeConsentId].map((repositoryId) =>
        createReviewEvidence({
          repositoryId,
          updatedAt: new Date("2026-11-18T09:00:00Z"),
        }),
      ),
    )
    await prisma.learningRun.createMany({
      data: [
        {
          repositoryId: consentedId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"a".repeat(64)}`,
          failureCode: "grant_required",
          failureSummary: "Review comment consent is required.",
          createdAt: new Date("2026-11-18T09:00:00Z"),
          finishedAt: new Date("2026-11-18T09:30:00Z"),
        },
        {
          repositoryId: staleConsentId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"b".repeat(64)}`,
          failureCode: "grant_required",
          failureSummary: "Review comment consent is required.",
          createdAt: new Date("2026-11-18T11:00:00Z"),
          finishedAt: new Date("2026-11-18T11:30:00Z"),
        },
        {
          repositoryId: sameTimeConsentId,
          scheduled: true,
          state: "FAILED",
          snapshotDigest: `sha256:${"c".repeat(64)}`,
          failureCode: "grant_required",
          failureSummary: "Review comment consent is required.",
          createdAt: consentAt,
          finishedAt: new Date("2026-11-18T10:30:00Z"),
        },
      ],
    })

    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual(
      [],
    )
    await expect(
      listDueLearningRepositories(prisma, {
        requireGitHubId: false,
        hubReviewCommentConsentEnabled: false,
      }),
    ).resolves.toEqual([])
    await expect(
      listDueLearningRepositories(prisma, {
        requireGitHubId: false,
        hubReviewCommentConsentEnabled: true,
      }),
    ).resolves.toEqual([{ id: consentedId, reviewCommentsDue: true }])
  })

  it("schedules notes without consuming review comments that still need consent", async () => {
    const repositoryId = randomUUID()
    const notesReceivedAt = new Date("2026-11-18T10:00:00Z")
    await prisma.repository.create({
      data: {
        id: repositoryId,
        nameWithOwner: "team/notes-and-comments",
        defaultBranch: "main",
        learningSetting: {
          create: {
            noteGrantId: "pick-polish-grant",
            notesReceivedAt,
          },
        },
      },
    })
    await createReviewEvidence({
      repositoryId,
      updatedAt: new Date("2026-11-18T09:00:00Z"),
    })

    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: false },
    ])

    const noteRun = await prisma.learningRun.create({
      data: {
        repositoryId,
        scheduled: true,
        reviewCommentsDue: false,
        state: "SUCCEEDED",
        commentsRemaining: 1,
        snapshotDigest: null,
        reviewActivitySnapshot: {},
        createdAt: new Date("2026-11-18T11:00:00Z"),
        startedAt: new Date("2026-11-18T11:00:00Z"),
        finishedAt: new Date("2026-11-18T11:30:00Z"),
      },
    })
    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: false },
    ])
    await prisma.learningRun.update({ where: { id: noteRun.id }, data: { commentsRemaining: 0 } })
    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: true },
    ])

    await prisma.learningRun.create({
      data: {
        repositoryId,
        scheduled: true,
        reviewCommentsDue: true,
        state: "FAILED",
        snapshotDigest: `sha256:${"a".repeat(64)}`,
        failureCode: "grant_required",
        failureSummary: "Review comment consent is required.",
        createdAt: new Date("2026-11-18T12:00:00Z"),
        finishedAt: new Date("2026-11-18T12:30:00Z"),
      },
    })
    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual(
      [],
    )
  })

  it.each([
    {
      source: "explicit notes",
      scheduled: false,
      imported: false,
      commentsRemaining: 2,
      suggestionsRemaining: 0,
    },
    {
      source: "mixed",
      scheduled: true,
      imported: true,
      commentsRemaining: 0,
      suggestionsRemaining: 1,
    },
    {
      source: "partially failed",
      scheduled: true,
      imported: true,
      commentsRemaining: 1,
      suggestionsRemaining: 0,
    },
  ])("resumes unfinished notes from a $source run with review imports off", async (run) => {
    const repositoryId = randomUUID()
    const beforeRun = new Date("2026-11-18T10:00:00Z")
    await prisma.repository.create({
      data: {
        id: repositoryId,
        nameWithOwner: "team/capped-notes",
        defaultBranch: "main",
        learningSetting: {
          create: {
            noteGrantId: "note-grant",
            notesReceivedAt: beforeRun,
            reviewCommentsTurnedOff: true,
          },
        },
      },
    })
    const thread = await createReviewEvidence({ repositoryId, updatedAt: beforeRun })
    await prisma.learningRun.create({
      data: {
        repositoryId,
        state: "SUCCEEDED",
        reviewCommentsDue: false,
        createdAt: new Date("2026-11-18T10:15:00Z"),
        startedAt: new Date("2026-11-18T10:15:00Z"),
        finishedAt: new Date("2026-11-18T10:30:00Z"),
      },
    })
    const active = await prisma.learningRun.create({
      data: {
        repositoryId,
        scheduled: run.scheduled,
        state: "RUNNING",
        createdAt: new Date("2026-11-18T11:00:00Z"),
        startedAt: new Date("2026-11-18T11:00:00Z"),
        reviewCommentsDue: true,
        reviewActivitySnapshot: { [thread.id]: thread.activityVersion },
        commentsRemaining: run.commentsRemaining,
      },
    })
    await finishLearningRun(
      prisma,
      active.id,
      run.source === "partially failed"
        ? {
            state: "FAILED",
            failureCode: "failed",
            failureSummary: "Labeling was interrupted.",
            finishedAt: new Date("2026-11-18T11:30:00Z"),
          }
        : {
            state: "SUCCEEDED",
            reviewCommentsImported: run.imported,
            suggestions: 0,
            suggestionsRemaining: run.suggestionsRemaining,
            finishedAt: new Date("2026-11-18T11:30:00Z"),
          },
    )
    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: false },
    ])
  })

  it("still discovers unchanged reviews after a successful run skipped their import", async () => {
    const repositoryId = randomUUID()
    await prisma.repository.create({
      data: { id: repositoryId, nameWithOwner: "team/skipped-reviews", defaultBranch: "main" },
    })
    const thread = await createReviewEvidence({ repositoryId, updatedAt: new Date() })
    const run = await prisma.learningRun.create({
      data: {
        repositoryId,
        state: "RUNNING",
        startedAt: new Date(),
        reviewActivitySnapshot: { [thread.id]: thread.activityVersion },
      },
    })
    await finishLearningRun(prisma, run.id, {
      state: "SUCCEEDED",
      reviewCommentsImported: false,
      suggestions: 0,
      suggestionsRemaining: 0,
      finishedAt: new Date(),
    })
    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: true },
    ])
  })

  it("finds review evidence committed after snapshot capture with an earlier timestamp", async () => {
    const repositoryId = randomUUID()
    await prisma.repository.create({
      data: {
        id: repositoryId,
        githubRepositoryId: 107n,
        nameWithOwner: "team/during-run",
        defaultBranch: "main",
      },
    })
    const thread = await createReviewEvidence({
      repositoryId,
      updatedAt: new Date("2026-11-18T08:00:00Z"),
    })
    const databaseUrl = process.env.DATABASE_URL
    if (!databaseUrl) throw new Error("DATABASE_URL is required.")
    const reviewDatabase = new pg.Client({ connectionString: databaseUrl })
    await reviewDatabase.connect()
    let committed = false
    try {
      await reviewDatabase.query("BEGIN")
      await reviewDatabase.query(
        `UPDATE review_threads
         SET activity_version = activity_version + 1, updated_at = $2
         WHERE id = $1`,
        [thread.id, new Date("2026-11-18T08:30:00Z")],
      )
      await reviewDatabase.query(
        `UPDATE review_comments
         SET body = 'Review evidence committed after learning', updated_at = $2
         WHERE thread_id = $1`,
        [thread.id, new Date("2026-11-18T08:30:00Z")],
      )

      const source = createReviewCommentLearningSource(prisma, "https://hub.example.com")
      const snapshot = await source.captureCompleteSnapshot({ repositoryId })
      await prisma.learningRun.create({
        data: {
          repositoryId,
          state: "SUCCEEDED",
          snapshotDigest: snapshot.digest,
          reviewActivitySnapshot: snapshot.reviewActivitySnapshot,
          startedAt: new Date("2026-11-18T09:00:00Z"),
          finishedAt: new Date("2026-11-18T10:00:00Z"),
        },
      })
      await expect(
        listDueLearningRepositories(prisma, { requireGitHubId: false }),
      ).resolves.toEqual([])
      await reviewDatabase.query("COMMIT")
      committed = true
    } finally {
      if (!committed) await reviewDatabase.query("ROLLBACK")
      await reviewDatabase.end()
    }

    await expect(listDueLearningRepositories(prisma, { requireGitHubId: false })).resolves.toEqual([
      { id: repositoryId, reviewCommentsDue: true },
    ])
  })
})
