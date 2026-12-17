import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"

import { createDecisionModelStore } from "../../domains/decision-model/create-decision-model-store/index.ts"
import { withDecisionModelBudgetLock } from "../../integrations/postgres/with-decision-model-budget-lock/index.ts"
import { prisma } from "../../integrations/prisma/index.ts"
import { getDatabaseUrl } from "../../../test/database/get-database-url"
import { createOrGetDecisionTrainingJob } from "./create-or-get-decision-training-job/index.ts"

describe("decision training job repositories", () => {
  async function configuredRepository() {
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/design", defaultBranch: "main" },
    })
    await prisma.decisionModelConfiguration.create({
      data: {
        repositoryId: repository.id,
        enabled: true,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        monthlyBudgetCredits: "10",
      },
    })
    return { membership, repository }
  }

  it("converges concurrent requests with the same idempotency key", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/design", defaultBranch: "main" },
    })
    const input = {
      repositoryId: repository.id,
      requestedByMembershipId: null,
      idempotencyKey: randomUUID(),
      configurationGeneration: 1,
      backend: "fixture",
      maxUpdates: 8,
      maxSeconds: 300,
      budgetCredits: "10",
      consentGrantId: "grant_training",
      trainingExportId: "export_training",
      evidenceDigest: `sha256:${"9".repeat(64)}`,
      exportDigest: `sha256:${"a".repeat(64)}`,
      repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
      questionDigest: `sha256:${"b".repeat(64)}`,
      buildSetDigest: `sha256:${"c".repeat(64)}`,
      tasksetDigest: `sha256:${"d".repeat(64)}`,
    }

    const results = await Promise.all([
      createOrGetDecisionTrainingJob(prisma, input),
      createOrGetDecisionTrainingJob(prisma, input),
    ])

    expect(new Set(results.map(({ job }) => job.id))).toHaveLength(1)
    expect(results.filter(({ created }) => created)).toHaveLength(1)
  })

  it("enforces training bounds for direct database writers", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/design", defaultBranch: "main" },
    })

    await expect(
      prisma.decisionModelConfiguration.create({
        data: {
          repositoryId: repository.id,
          enabled: true,
          backend: "fixture",
          maxUpdates: 0,
          maxSeconds: 300,
          monthlyBudgetCredits: "10",
        },
      }),
    ).rejects.toThrow()
  })

  it("atomically reserves the monthly budget, keeps active reservations into later months, and records one request audit", async () => {
    const { membership, repository } = await configuredRepository()
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(true),
    })
    const taskset = {
      upload: {
        schemaVersion: "replica.decision-taskset-upload/v1" as const,
        manifest: {},
        tasks: [{}],
        images: [
          {
            path: "screenshots/home.png",
            mediaType: "image/png",
            digest: `sha256:${"f".repeat(64)}`,
            dataBase64: "AQID",
          },
        ],
      },
      consentGrantId: "grant_training",
      trainingExportId: "export_training",
      evidenceDigest: `sha256:${"9".repeat(64)}`,
      exportDigest: `sha256:${"a".repeat(64)}`,
      repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
      questionDigest: `sha256:${"b".repeat(64)}`,
      buildSetDigest: `sha256:${"c".repeat(64)}`,
      tasksetDigest: `sha256:${"d".repeat(64)}`,
    }
    const settings = {
      enabled: true,
      backend: "fixture",
      maxUpdates: 8,
      maxSeconds: 300,
      monthlyBudgetCredits: "10",
    }

    const results = await Promise.allSettled(
      ["request-one", "request-two"].map((idempotencyKey) =>
        store.createOrGetJob({
          repositoryId: repository.id,
          requestedByMembershipId: membership.id,
          idempotencyKey,
          configurationGeneration: 1,
          settings,
          taskset,
        }),
      ),
    )

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1)
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1)
    expect(await prisma.decisionTrainingJob.count()).toBe(1)
    expect(
      await prisma.securityAudit.count({ where: { action: "decision.training.requested" } }),
    ).toBe(1)
    const since = new Date()
    since.setUTCDate(1)
    since.setUTCHours(0, 0, 0, 0)
    await expect(store.getMonthlyUsageCredits(repository.id, since)).resolves.toBe("0")
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("10")
    await prisma.decisionTrainingJob.updateMany({
      data: { createdAt: new Date(since.getTime() - 1) },
    })
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("10")
    await prisma.decisionTrainingJob.updateMany({ data: { createdAt: new Date() } })
    await prisma.decisionTrainingJob.updateMany({ data: { state: "FAILED" } })
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("10")
    await prisma.decisionTrainingJob.updateMany({
      data: { usageQuantity: "2", usageUnit: "credits" },
    })
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("2")
    await prisma.decisionTrainingJob.updateMany({
      data: { createdAt: new Date(since.getTime() - 1), finishedAt: new Date() },
    })
    await expect(store.getMonthlyUsageCredits(repository.id, since)).resolves.toBe("2")
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("2")
    await prisma.decisionTrainingJob.updateMany({ data: { usageQuantity: null, usageUnit: null } })
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("10")
    await prisma.decisionTrainingJob.updateMany({
      data: { finishedAt: new Date(since.getTime() - 1) },
    })
    await expect(store.getMonthlyCommittedCredits(repository.id, since)).resolves.toBe("0")
  })

  it("does not replace or re-audit a terminal state", async () => {
    const { membership, repository } = await configuredRepository()
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(true),
    })
    const created = await store.createOrGetJob({
      repositoryId: repository.id,
      requestedByMembershipId: membership.id,
      idempotencyKey: "terminal-state",
      configurationGeneration: 1,
      settings: {
        enabled: true,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        monthlyBudgetCredits: "10",
      },
      taskset: {
        upload: {
          schemaVersion: "replica.decision-taskset-upload/v1" as const,
          manifest: {},
          tasks: [{}],
          images: [
            {
              path: "screenshots/home.png",
              mediaType: "image/png",
              digest: `sha256:${"f".repeat(64)}`,
              dataBase64: "AQID",
            },
          ],
        },
        consentGrantId: "grant_training",
        trainingExportId: "export_training",
        evidenceDigest: `sha256:${"9".repeat(64)}`,
        exportDigest: `sha256:${"a".repeat(64)}`,
        repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
        questionDigest: `sha256:${"b".repeat(64)}`,
        buildSetDigest: `sha256:${"c".repeat(64)}`,
        tasksetDigest: `sha256:${"d".repeat(64)}`,
      },
    })
    await store.updateJobState({
      jobId: created.job.id,
      state: "FAILED",
      audit: {
        actorMembershipId: membership.id,
        outcome: "failed",
        reason: "runtime_failed",
        repositoryId: repository.id,
      },
    })

    const retained = await store.updateJobState({
      jobId: created.job.id,
      state: "CANCELLED",
      audit: {
        actorMembershipId: membership.id,
        outcome: "cancelled",
        repositoryId: repository.id,
      },
    })

    expect(retained.state).toBe("FAILED")
    expect(
      await prisma.securityAudit.count({ where: { action: "decision.training.cancelled" } }),
    ).toBe(0)
  })

  it.each([
    ["omitted", undefined],
    ["empty", []],
  ])(
    "keeps an unknown terminal charge reserved when usage is %s after partial running usage and refuses sub-credit balances",
    async (_, terminalUsage) => {
      const { membership, repository } = await configuredRepository()
      const store = createDecisionModelStore(prisma, {
        authorizeRepositoryAdministration: () => Promise.resolve(true),
      })
      const settings = {
        enabled: true,
        backend: "fixture",
        maxUpdates: 8,
        maxSeconds: 300,
        monthlyBudgetCredits: "10",
      }
      const taskset = {
        upload: {
          schemaVersion: "replica.decision-taskset-upload/v1" as const,
          manifest: {},
          tasks: [{}],
          images: [
            {
              path: "screenshots/home.png",
              mediaType: "image/png",
              digest: `sha256:${"f".repeat(64)}`,
              dataBase64: "AQID",
            },
          ],
        },
        consentGrantId: "grant_training",
        trainingExportId: "export_training",
        evidenceDigest: `sha256:${"9".repeat(64)}`,
        exportDigest: `sha256:${"a".repeat(64)}`,
        repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
        questionDigest: `sha256:${"b".repeat(64)}`,
        buildSetDigest: `sha256:${"c".repeat(64)}`,
        tasksetDigest: `sha256:${"d".repeat(64)}`,
      }
      const first = await store.createOrGetJob({
        repositoryId: repository.id,
        requestedByMembershipId: membership.id,
        idempotencyKey: "unknown-terminal-usage",
        configurationGeneration: 1,
        settings,
        taskset,
      })
      await store.updateJobState({
        jobId: first.job.id,
        state: "RUNNING",
        usage: [
          {
            connector: "fixture",
            kind: "training",
            quantity: 1,
            unit: "credits",
            cost: null,
            currency: null,
            source: "runtime",
            metadata: {},
          },
        ],
      })
      await store.updateJobState({
        jobId: first.job.id,
        state: "FAILED",
        failureCode: "provider_failed",
        usage: terminalUsage,
      })

      await expect(
        store.createOrGetJob({
          repositoryId: repository.id,
          requestedByMembershipId: membership.id,
          idempotencyKey: "second-after-unknown",
          configurationGeneration: 1,
          settings,
          taskset,
        }),
      ).rejects.toMatchObject({ code: "budget_exceeded" })

      await prisma.decisionTrainingJob.update({
        where: { id: first.job.id },
        data: { usageQuantity: "9.5", usageUnit: "credits", budgetCredits: "0" },
      })
      await expect(
        store.createOrGetJob({
          repositoryId: repository.id,
          requestedByMembershipId: membership.id,
          idempotencyKey: "sub-credit-balance",
          configurationGeneration: 1,
          settings,
          taskset,
        }),
      ).rejects.toMatchObject({ code: "budget_exceeded" })
    },
  )
  it("rejects a reservation when authority ends while waiting for the settings row", async () => {
    const { membership, repository } = await configuredRepository()
    let authorizations = 0
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(authorizations++ === 0),
    })

    await expect(
      store.createOrGetJob({
        repositoryId: repository.id,
        requestedByMembershipId: membership.id,
        idempotencyKey: "authority-ended",
        configurationGeneration: 1,
        settings: {
          enabled: true,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          monthlyBudgetCredits: "10",
        },
        taskset: {
          upload: {
            schemaVersion: "replica.decision-taskset-upload/v1" as const,
            manifest: {},
            tasks: [{}],
            images: [],
          },
          consentGrantId: "grant_training",
          trainingExportId: "export_training",
          evidenceDigest: `sha256:${"9".repeat(64)}`,
          exportDigest: `sha256:${"a".repeat(64)}`,
          repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
          questionDigest: `sha256:${"b".repeat(64)}`,
          buildSetDigest: `sha256:${"c".repeat(64)}`,
          tasksetDigest: `sha256:${"d".repeat(64)}`,
        },
      }),
    ).rejects.toMatchObject({ code: "access_denied" })
    expect(authorizations).toBe(2)
    await expect(prisma.decisionTrainingJob.count()).resolves.toBe(0)
  })

  it("authorizes before locking the repository budget or settings and refuses a held budget", async () => {
    const { membership, repository } = await configuredRepository()
    const settings = {
      enabled: true,
      backend: "fixture",
      maxUpdates: 8,
      maxSeconds: 300,
      monthlyBudgetCredits: "10",
    }
    const taskset = {
      upload: {
        schemaVersion: "replica.decision-taskset-upload/v1" as const,
        manifest: {},
        tasks: [{}],
        images: [
          {
            path: "screenshots/home.png",
            mediaType: "image/png",
            digest: `sha256:${"f".repeat(64)}`,
            dataBase64: "AQID",
          },
        ],
      },
      consentGrantId: "grant_training",
      trainingExportId: "export_training",
      evidenceDigest: `sha256:${"9".repeat(64)}`,
      exportDigest: `sha256:${"a".repeat(64)}`,
      repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
      questionDigest: `sha256:${"b".repeat(64)}`,
      buildSetDigest: `sha256:${"c".repeat(64)}`,
      tasksetDigest: `sha256:${"d".repeat(64)}`,
    }
    const heldDuringAuthorization: string[] = []
    let authorizations = 0
    const store = createDecisionModelStore(prisma, {
      async authorizeRepositoryAdministration() {
        // The entry check must run before any lock; the recheck after the row lock is expected.
        if (authorizations++ % 2 === 1) return true
        // Another connection probes the locks a session-bound authorizer could wait behind.
        await prisma.$transaction(async (transaction) => {
          const [budget] = await transaction.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(1919242349, hashtext(${repository.id})) AS locked
          `
          if (!budget?.locked) heldDuringAuthorization.push("budget")
          const configuration = await transaction.$queryRaw<Array<{ id: string }>>`
            SELECT id
            FROM decision_model_configurations
            WHERE repository_id = ${repository.id}::uuid
            FOR UPDATE SKIP LOCKED
          `
          if (configuration.length === 0) heldDuringAuthorization.push("configuration")
        })
        return true
      },
    })
    const input = {
      repositoryId: repository.id,
      requestedByMembershipId: membership.id,
      configurationGeneration: 1,
      settings,
      taskset,
    }

    await store.createOrGetJob({ ...input, idempotencyKey: "authorized-first" })
    expect(heldDuringAuthorization).toEqual([])

    await expect(
      withDecisionModelBudgetLock({
        databaseUrl: getDatabaseUrl(),
        repositoryId: repository.id,
        run: () => store.createOrGetJob({ ...input, idempotencyKey: "during-evaluation" }),
      }),
    ).rejects.toMatchObject({ code: "control_busy" })
    expect(await prisma.decisionTrainingJob.count()).toBe(1)
  })
})
