import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { deferred } from "../../../../../test/ws/deferred"
import { getDatabaseUrl } from "../../../../../test/database/get-database-url"
import { endHubSession } from "../../../../domains/admission/end-hub-session"
import { createDecisionRuntimeClient } from "../../../../integrations/decision-runtime/create-decision-runtime-client"
import { prisma } from "../../../../integrations/prisma"
import { createDecisionModelRouteDependencies } from "."

async function evaluationFixture(
  fetch: typeof globalThis.fetch,
  getCredential: () => Promise<{
    token: string
    expiresAt: Date
  }>,
  sessionExpiresAt = new Date(Date.now() + 60_000),
  verify = () => Promise.resolve(),
) {
  const provider = await prisma.authenticationProvider.create({
    data: { key: "github", enabled: false },
  })
  const revision = await prisma.authenticationProviderRevision.create({
    data: { configurationDigest: "a".repeat(64), providerId: provider.id, revision: 1 },
  })
  await prisma.authenticationProvider.update({
    data: { enabled: true, selectedRevisionId: revision.id },
    where: { id: provider.id },
  })
  const user = await prisma.user.create({
    data: { membership: { create: {} } },
    include: { membership: true },
  })
  const membershipId = user.membership!.id
  const identity = await prisma.externalIdentity.create({
    data: { issuer: "https://github.com", provider: "github", subject: "17", userId: user.id },
  })
  const repository = await prisma.repository.create({
    data: { defaultBranch: "main", githubRepositoryId: 17n, nameWithOwner: "octo/example" },
  })
  await prisma.repositoryAccessGrant.create({
    data: {
      accessLevel: "ADMIN",
      membershipId,
      observedAt: new Date(),
      repositoryId: repository.id,
    },
  })
  const revocation = await prisma.sessionRevocationState.findUniqueOrThrow({
    where: { key: "global" },
  })
  const sessionDigest = "b".repeat(64)
  await prisma.hubSession.create({
    data: {
      digest: sessionDigest,
      expiresAt: sessionExpiresAt,
      externalIdentityId: identity.id,
      membershipId,
      providerRevisionId: revision.id,
      revocationRevision: revocation.revision,
    },
  })
  await prisma.decisionModelConfiguration.create({
    data: {
      repositoryId: repository.id,
      enabled: true,
      backend: "fixture",
      maxUpdates: 8,
      maxSeconds: 300,
      monthlyBudgetCredits: "100",
    },
  })
  const prototype = await prisma.prototype.create({
    data: { repositoryId: repository.id, branchName: "main", name: "Example" },
  })
  const build = await prisma.build.create({
    data: { prototypeId: prototype.id, number: 1, state: "successful" },
  })
  const digest = `sha256:${"a".repeat(64)}`
  const job = await prisma.decisionTrainingJob.create({
    data: {
      repositoryId: repository.id,
      requestedByMembershipId: membershipId,
      idempotencyKey: "training-1",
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
  const candidate = await prisma.decisionCandidate.create({
    data: {
      repositoryId: repository.id,
      trainingJobId: job.id,
      runtimeCandidateId: "runtime-candidate-1",
      tasksetDigest: digest,
      manifestDigest: digest,
      evaluationDigest: digest,
      productionEligible: true,
    },
  })
  await prisma.decisionModelPromotion.create({
    data: {
      repositoryId: repository.id,
      candidateId: candidate.id,
      promotedByMembershipId: membershipId,
      runtimeGeneration: 1n,
      operation: "PROMOTE",
    },
  })
  const runtime = createDecisionRuntimeClient({
    baseUrl: "https://runtime.example.test",
    credentialProvider: { key: "fixture", configurationDigest: digest, getCredential },
    fetch,
  })
  const dependencies = createDecisionModelRouteDependencies({
    applicationOrigin: "https://hub.example.test",
    databaseUrl: getDatabaseUrl(),
    currentSession: {} as never,
    logger: {} as never,
    tasksetSource: {} as never,
    runtimeForRepository: () => runtime,
    prepareBuildEvaluation: () =>
      Promise.resolve({
        state: {},
        images: [],
        questions: {},
        route: "/",
        views: [],
        questionDigest: digest,
        withCurrentQuestions: <Result>(
          send: (verify: () => Promise<void>, publication: AbortSignal) => Promise<Result>,
        ) => send(verify, new AbortController().signal),
        screenshotSetDigest: digest,
      }),
  })
  return {
    dependencies,
    input: {
      repositoryId: repository.id,
      actorMembershipId: membershipId,
      sessionDigest,
      buildId: build.id,
    },
  }
}

describe("createDecisionModelRouteDependencies()", () => {
  it("does not save settings when the session expires while waiting for the settings row", async () => {
    const { dependencies, input } = await evaluationFixture(
      vi.fn(),
      () => Promise.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) }),
      new Date(Date.now() + 1_000),
    )
    let save: Promise<unknown> | undefined
    await prisma.$transaction(
      async (transaction) => {
        await transaction.$queryRaw`
          SELECT id FROM decision_model_configurations
          WHERE repository_id = ${input.repositoryId}::uuid
          FOR UPDATE
        `
        save = dependencies.saveSettings({
          ...input,
          settings: {
            enabled: true,
            backend: "fixture",
            maxUpdates: 4,
            maxSeconds: 300,
            monthlyBudgetCredits: "50",
          },
        })
        void save.catch(() => {})
        await new Promise((resolve) => setTimeout(resolve, 1_500))
      },
      { timeout: 10_000 },
    )

    await expect(save).rejects.toMatchObject({ code: "access_denied" })
    await expect(
      prisma.decisionModelConfiguration.findUniqueOrThrow({
        where: { repositoryId: input.repositoryId },
      }),
    ).resolves.toMatchObject({ maxUpdates: 8, generation: 1 })
  }, 15_000)

  it("does not send after sign-out completes while runtime credentials are pending", async () => {
    const credentialsEntered = deferred<void>()
    const credentials = deferred<{ token: string; expiresAt: Date }>()
    const fetch = vi.fn<typeof globalThis.fetch>()
    const { dependencies, input } = await evaluationFixture(fetch, async () => {
      credentialsEntered.resolve()
      return credentials.promise
    })
    const evaluation = dependencies.evaluateBuild(input)
    void evaluation.catch(() => {})

    try {
      await Promise.race([credentialsEntered.promise, evaluation])
      await expect(
        endHubSession(input.sessionDigest, { createId: randomUUID, database: prisma }),
      ).resolves.toBe(true)
    } finally {
      credentials.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) })
    }

    await expect(evaluation).rejects.toMatchObject({ code: "access_denied" })
    expect(fetch).not.toHaveBeenCalled()
    await expect(prisma.decisionBuildEvaluation.count()).resolves.toBe(0)
  })

  it("does not send when the session expires while learnings are being verified", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const verify = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 1_500)))
    const { dependencies, input } = await evaluationFixture(
      fetch,
      () => Promise.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) }),
      new Date(Date.now() + 1_000),
      verify,
    )

    await expect(dependencies.evaluateBuild(input)).rejects.toMatchObject({
      code: "access_denied",
    })
    expect(verify).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  }, 15_000)

  it("allows sign-out during inference, saves usage, and denies the resulting findings", async () => {
    const sent = deferred<void>()
    const response = deferred<Response>()
    let signOut: Promise<boolean> | undefined
    let sessionDigest = ""
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => {
      signOut = endHubSession(sessionDigest, { createId: randomUUID, database: prisma })
      sent.resolve()
      return response.promise
    })
    const { dependencies, input } = await evaluationFixture(fetch, () =>
      Promise.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) }),
    )
    sessionDigest = input.sessionDigest
    const evaluation = dependencies.evaluateBuild(input)
    void evaluation.catch(() => {})

    try {
      await Promise.race([sent.promise, evaluation])
      expect(signOut).toBeDefined()
      await expect(signOut).resolves.toBe(true)
    } finally {
      response.resolve(
        new Response(
          JSON.stringify({
            id: "evaluation-1",
            candidateId: "runtime-candidate-1",
            promotionGeneration: 1,
            evaluations: [],
            usage: [
              {
                connector: "fixture",
                kind: "inference",
                quantity: 2,
                unit: "credits",
                cost: null,
                currency: null,
                source: "runtime",
                metadata: {},
              },
            ],
          }),
        ),
      )
    }
    await expect(evaluation).rejects.toMatchObject({ code: "access_denied" })
    await expect(
      prisma.decisionBuildEvaluation.findMany({ where: { repositoryId: input.repositoryId } }),
    ).resolves.toMatchObject([
      {
        runtimeEvaluationId: "evaluation-1",
        usageRecords: [expect.objectContaining({ quantity: 2, unit: "credits" })],
      },
    ])
  })
  it("does not send when a matching withdrawal commits while runtime credentials are pending", async () => {
    const credentialsEntered = deferred<void>()
    const credentials = deferred<{ token: string; expiresAt: Date }>()
    const fetch = vi.fn<typeof globalThis.fetch>()
    const { dependencies, input } = await evaluationFixture(fetch, async () => {
      credentialsEntered.resolve()
      return credentials.promise
    })
    const evaluation = dependencies.evaluateBuild(input)
    void evaluation.catch(() => {})

    try {
      await Promise.race([credentialsEntered.promise, evaluation])
      await prisma.$transaction(
        async (transaction) => {
          // Hold the deletion's configuration lock while the evaluation reaches dispatch.
          await transaction.$queryRaw`
            SELECT id FROM decision_model_configurations
            WHERE repository_id = ${input.repositoryId}::uuid
            FOR UPDATE
          `
          await transaction.decisionRuntimeDeletion.create({
            data: {
              repositoryId: input.repositoryId,
              idempotencyKey: "withdrawal-1",
              grantId: "grant-1",
              reason: "Training consent was withdrawn.",
            },
          })
          credentials.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) })
          await new Promise((resolve) => setTimeout(resolve, 500))
        },
        { timeout: 10_000 },
      )
    } finally {
      credentials.resolve({ token: "fixture", expiresAt: new Date(Date.now() + 60_000) })
    }

    await expect(evaluation).rejects.toMatchObject({ code: "deletion_revoked" })
    expect(fetch).not.toHaveBeenCalled()
  })
})
