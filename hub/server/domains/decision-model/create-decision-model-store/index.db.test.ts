import { describe, expect, it } from "vitest"

import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { withDecisionModelBudgetLock } from "../../../integrations/postgres/with-decision-model-budget-lock"
import { prisma } from "../../../integrations/prisma"
import { createDecisionModelStore } from "."

describe("createDecisionModelStore()", () => {
  it("saves promotion and rollback with success audits after administrator authority ends", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/promotion-audit", defaultBranch: "main" },
    })
    const user = await prisma.user.create({
      data: { membership: { create: {} } },
      include: { membership: true },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const candidates = []
    for (const name of ["first", "second"]) {
      const job = await prisma.decisionTrainingJob.create({
        data: {
          repositoryId: repository.id,
          requestedByMembershipId: user.membership!.id,
          idempotencyKey: name,
          configurationGeneration: 1,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          budgetCredits: "10",
          consentGrantId: "grant-1",
          trainingExportId: "export-1",
          evidenceDigest: digest,
          exportDigest: digest,
          repeatableReviewSnapshotDigest: digest,
          questionDigest: digest,
          buildSetDigest: digest,
          tasksetDigest: digest,
          state: "SUCCEEDED",
        },
      })
      candidates.push(
        await prisma.decisionCandidate.create({
          data: {
            repositoryId: repository.id,
            trainingJobId: job.id,
            runtimeCandidateId: name,
            tasksetDigest: digest,
            manifestDigest: digest,
            evaluationDigest: digest,
            productionEligible: true,
          },
        }),
      )
    }
    const [first, second] = candidates
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(false),
    })
    await store.savePromotion({
      repositoryId: repository.id,
      candidateId: second!.id,
      previousCandidateId: first!.id,
      promotedByMembershipId: user.membership!.id,
      runtimeGeneration: 2,
      operation: "PROMOTE",
      requireLiveAuthority: false,
    })
    await store.savePromotion({
      repositoryId: repository.id,
      candidateId: first!.id,
      previousCandidateId: second!.id,
      promotedByMembershipId: user.membership!.id,
      runtimeGeneration: 3,
      operation: "ROLLBACK",
      requireLiveAuthority: false,
    })
    await expect(
      store.savePromotion({
        repositoryId: repository.id,
        candidateId: second!.id,
        previousCandidateId: first!.id,
        promotedByMembershipId: user.membership!.id,
        runtimeGeneration: 4,
        operation: "PROMOTE",
        requireLiveAuthority: true,
      }),
    ).rejects.toMatchObject({ status: 403, code: "access_denied" })

    await expect(
      prisma.decisionModelPromotion.findMany({
        where: { repositoryId: repository.id },
        orderBy: { runtimeGeneration: "asc" },
      }),
    ).resolves.toMatchObject([
      { candidateId: second!.id, previousCandidateId: first!.id, runtimeGeneration: 2n },
      { candidateId: first!.id, previousCandidateId: second!.id, runtimeGeneration: 3n },
    ])
    await expect(
      prisma.securityAudit.findMany({
        where: { targetId: { in: [first!.id, second!.id] } },
        orderBy: { action: "asc" },
      }),
    ).resolves.toMatchObject([
      {
        action: "decision.promote.succeeded",
        outcome: "SUCCESS",
        targetId: second!.id,
        context: {
          actorMembershipId: user.membership!.id,
          repositoryId: repository.id,
          generation: 2,
        },
      },
      {
        action: "decision.rollback.succeeded",
        outcome: "SUCCESS",
        targetId: first!.id,
        context: {
          actorMembershipId: user.membership!.id,
          repositoryId: repository.id,
          generation: 3,
        },
      },
    ])
  })

  it("records Build inference credits after the session ends, once, and only for this month", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/inference-usage", defaultBranch: "main" },
    })
    const user = await prisma.user.create({
      data: { membership: { create: {} } },
      include: { membership: true },
    })
    const prototype = await prisma.prototype.create({
      data: { repositoryId: repository.id, branchName: "checkout", name: "Checkout" },
    })
    const build = await prisma.build.create({
      data: { prototypeId: prototype.id, number: 1, state: "successful" },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const job = await prisma.decisionTrainingJob.create({
      data: {
        repositoryId: repository.id,
        requestedByMembershipId: user.membership!.id,
        idempotencyKey: "usage",
        configurationGeneration: 1,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        budgetCredits: "10",
        consentGrantId: "grant-1",
        trainingExportId: "export-1",
        evidenceDigest: digest,
        exportDigest: digest,
        repeatableReviewSnapshotDigest: digest,
        questionDigest: digest,
        buildSetDigest: digest,
        tasksetDigest: digest,
        state: "SUCCEEDED",
        usageQuantity: "1.25",
        usageUnit: "credits",
      },
    })
    const candidate = await prisma.decisionCandidate.create({
      data: {
        repositoryId: repository.id,
        trainingJobId: job.id,
        runtimeCandidateId: "candidate-1",
        tasksetDigest: digest,
        manifestDigest: digest,
        evaluationDigest: digest,
        productionEligible: true,
      },
    })
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(false),
    })
    const input = {
      repositoryId: repository.id,
      buildId: build.id,
      candidateId: candidate.id,
      actorMembershipId: user.membership!.id,
      promotionGeneration: 1,
      questionDigest: digest,
      screenshotSetDigest: digest,
      responseDigest: digest,
      summary: { findings: [] },
      usage: [
        {
          connector: "fixture",
          kind: "inference",
          quantity: 0.75,
          unit: "credits",
          cost: null,
          currency: null,
          source: "runtime",
          metadata: {},
        },
        {
          connector: "fixture",
          kind: "inference",
          quantity: 200,
          unit: "seconds",
          cost: null,
          currency: null,
          source: "runtime",
          metadata: {},
        },
      ],
    }
    const evaluation = await store.saveBuildEvaluation(input)
    await store.saveBuildEvaluation(input)
    const since = new Date()
    since.setUTCDate(1)
    since.setUTCHours(0, 0, 0, 0)
    await expect(store.getMonthlyUsageCredits(repository.id, since)).resolves.toBe("2")
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("2")
    await prisma.decisionBuildEvaluation.update({
      where: { id: evaluation.id },
      data: { createdAt: new Date(since.getTime() - 1) },
    })
    await expect(store.getMonthlyUsageCredits(repository.id, since)).resolves.toBe("1.25")
  })

  it("keeps a taskset revoked when a disclosed permitting grant is withdrawn", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/revoked-taskset", defaultBranch: "main" },
    })
    const user = await prisma.user.create({
      data: { membership: { create: {} } },
      include: { membership: true },
    })
    const tasksetDigest = `sha256:${"a".repeat(64)}`
    await prisma.decisionRuntimeCopy.create({
      data: {
        repositoryId: repository.id,
        runtimeCopyId: "copy-1",
        kind: "taskset",
        runtimeConnector: "fixture",
        runtimeReference: "taskset:1",
        grantIds: ["grant-secondary"],
        useState: "ready",
        retention: {},
        disclosedAt: new Date(),
      },
    })
    await prisma.decisionRuntimeDeletion.create({
      data: {
        repositoryId: repository.id,
        requestedByMembershipId: user.membership!.id,
        idempotencyKey: "withdrawal-secondary",
        state: "FAILED",
        grantId: "grant-secondary",
        reason: "Training consent was withdrawn.",
      },
    })

    await expect(
      createDecisionModelStore(prisma).isTasksetRevoked!({
        repositoryId: repository.id,
        exportId: "export-other",
        grantId: "grant-primary",
        evidenceDigest: `sha256:${"b".repeat(64)}`,
        tasksetDigest,
      }),
    ).resolves.toBe(true)
  })

  it("records a runtime deletion during a Build evaluation and defers its cleanup", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/evaluating", defaultBranch: "main" },
    })
    const store = createDecisionModelStore(prisma)
    const deletion = {
      repositoryId: repository.id,
      requestedByMembershipId: null,
      idempotencyKey: "withdrawal-during-evaluation",
      selectors: { grantId: "grant-1" },
      reason: "Training consent was withdrawn.",
    }

    await withDecisionModelBudgetLock({
      databaseUrl: getDatabaseUrl(),
      repositoryId: repository.id,
      run: async () => {
        await expect(store.createOrGetDeletion!(deletion)).resolves.toMatchObject({
          state: "PENDING",
          cleanupDeferred: true,
        })
      },
    })

    await expect(prisma.decisionRuntimeDeletion.count()).resolves.toBe(1)
    await expect(store.createOrGetDeletion!(deletion)).resolves.toMatchObject({
      state: "PENDING",
      cleanupDeferred: false,
    })
  })

  it("releases a revoked job's credits only while no attempt has claimed it", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/revoked-claim", defaultBranch: "main" },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const job = await prisma.decisionTrainingJob.create({
      data: {
        repositoryId: repository.id,
        idempotencyKey: "revoked-claim",
        configurationGeneration: 1,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        budgetCredits: "10",
        consentGrantId: "grant-1",
        trainingExportId: "export-1",
        evidenceDigest: digest,
        exportDigest: digest,
        repeatableReviewSnapshotDigest: digest,
        questionDigest: digest,
        buildSetDigest: digest,
        tasksetDigest: digest,
      },
    })
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(false),
    })
    await store.markJobSubmitting(job.id)

    await expect(
      store.updateJobState({
        jobId: job.id,
        state: "CANCELLED",
        expectedStates: ["QUEUED"],
        failureCode: "deletion_revoked",
        zeroUsage: true,
      }),
    ).resolves.toMatchObject({ state: "SUBMITTING" })
    await expect(
      prisma.decisionTrainingJob.findUniqueOrThrow({ where: { id: job.id } }),
    ).resolves.toMatchObject({ state: "SUBMITTING", usageQuantity: null })
  })
  it("rolls back cancellation and rejection when authority ends while they wait on the target row", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/authority-after-wait", defaultBranch: "main" },
    })
    const user = await prisma.user.create({
      data: { membership: { create: {} } },
      include: { membership: true },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const jobData = {
      repositoryId: repository.id,
      requestedByMembershipId: user.membership!.id,
      configurationGeneration: 1,
      backend: "fixture",
      maxUpdates: 8,
      maxSeconds: 300,
      budgetCredits: "10",
      consentGrantId: "grant-1",
      trainingExportId: "export-1",
      evidenceDigest: digest,
      exportDigest: digest,
      repeatableReviewSnapshotDigest: digest,
      questionDigest: digest,
      buildSetDigest: digest,
      tasksetDigest: digest,
    }
    const queued = await prisma.decisionTrainingJob.create({
      data: { ...jobData, idempotencyKey: "queued" },
    })
    const running = await prisma.decisionTrainingJob.create({
      data: { ...jobData, idempotencyKey: "running", state: "RUNNING" },
    })
    const succeeded = await prisma.decisionTrainingJob.create({
      data: { ...jobData, idempotencyKey: "succeeded", state: "SUCCEEDED" },
    })
    const candidate = await prisma.decisionCandidate.create({
      data: {
        repositoryId: repository.id,
        trainingJobId: succeeded.id,
        runtimeCandidateId: "candidate",
        tasksetDigest: digest,
        manifestDigest: digest,
        evaluationDigest: digest,
        productionEligible: true,
      },
    })
    let checks = 0
    const store = createDecisionModelStore(prisma, {
      // Authority holds when each transaction starts and ends after its target-row wait.
      authorizeRepositoryAdministration: () => Promise.resolve(checks++ % 2 === 0),
    })
    const actor = { actorMembershipId: user.membership!.id, repositoryId: repository.id }
    const denied = { status: 403, code: "access_denied" }

    await expect(store.requestCancellation({ ...actor, jobId: queued.id })).rejects.toMatchObject(
      denied,
    )
    await expect(
      store.completeAdministratorCancellation({ ...actor, jobId: running.id, state: "CANCELLED" }),
    ).rejects.toMatchObject(denied)
    await expect(
      store.rejectCandidate({
        repositoryId: repository.id,
        candidateId: candidate.id,
        rejectedByMembershipId: user.membership!.id,
        reason: "Not useful.",
      }),
    ).rejects.toMatchObject(denied)

    await expect(
      prisma.decisionTrainingJob.findMany({
        where: { repositoryId: repository.id },
        orderBy: { idempotencyKey: "asc" },
        select: { idempotencyKey: true, state: true },
      }),
    ).resolves.toEqual([
      { idempotencyKey: "queued", state: "QUEUED" },
      { idempotencyKey: "running", state: "RUNNING" },
      { idempotencyKey: "succeeded", state: "SUCCEEDED" },
    ])
    await expect(
      prisma.decisionCandidate.findUniqueOrThrow({ where: { id: candidate.id } }),
    ).resolves.toMatchObject({ rejectedAt: null })
    await expect(
      prisma.securityAudit.count({
        where: { targetId: { in: [queued.id, running.id, candidate.id] } },
      }),
    ).resolves.toBe(0)
  })
  it("blocks candidate use while a withdrawal's runtime copies are undiscovered", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/undiscovered-deletion", defaultBranch: "main" },
    })
    const digest = `sha256:${"a".repeat(64)}`
    const job = await prisma.decisionTrainingJob.create({
      data: {
        repositoryId: repository.id,
        idempotencyKey: "trained",
        configurationGeneration: 1,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        budgetCredits: "10",
        consentGrantId: "grant-primary",
        trainingExportId: "export-1",
        evidenceDigest: digest,
        exportDigest: digest,
        repeatableReviewSnapshotDigest: digest,
        questionDigest: digest,
        buildSetDigest: digest,
        tasksetDigest: digest,
        state: "SUCCEEDED",
      },
    })
    const candidate = await prisma.decisionCandidate.create({
      data: {
        repositoryId: repository.id,
        trainingJobId: job.id,
        runtimeCandidateId: "candidate",
        tasksetDigest: digest,
        manifestDigest: digest,
        evaluationDigest: digest,
        productionEligible: true,
      },
    })
    const store = createDecisionModelStore(prisma)
    // Reading on the caller's transaction sees its uncommitted deletion.
    const deletion = await prisma.$transaction(async (transaction) => {
      const created = await transaction.decisionRuntimeDeletion.create({
        data: {
          repositoryId: repository.id,
          idempotencyKey: "withdrawal-secondary",
          state: "PENDING",
          grantId: "grant-secondary",
          reason: "Training consent was withdrawn.",
        },
      })
      await expect(
        store.isCandidateRevoked!(repository.id, candidate.id, transaction),
      ).resolves.toBe(true)
      return created
    })

    await expect(store.isCandidateRevoked!(repository.id, candidate.id)).resolves.toBe(true)

    await prisma.decisionRuntimeDeletion.update({
      where: { id: deletion.id },
      data: { runtimeDeletionId: "runtime-deletion-1" },
    })
    await expect(store.isCandidateRevoked!(repository.id, candidate.id)).resolves.toBe(false)
  })
})
