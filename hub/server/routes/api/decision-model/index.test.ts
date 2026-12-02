import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { describe, expect, it, vi } from "vitest"

import { createApp } from "../../../create-app"
import { DecisionModelError } from "../../../domains/decision-model/errors.ts"
import { hashAuthenticationValue } from "../../../domains/authentication/hash-authentication-value"
import { createLogger } from "../../../integrations/pino/create-logger"
import { createDecisionModelRouteDependencies } from "./create-decision-model-route-dependencies"
import type { DecisionModelRouteDependencies } from "./types.ts"

const repositoryMocks = vi.hoisted(() => ({
  findActiveRepository: vi.fn(),
  getDecisionModelOverview: vi.fn(),
  isEffectiveAdministrator: vi.fn(),
  lockRepositoryAdministratorAuthority: vi.fn(),
  lockRepositoryAdministratorSession: vi.fn(),
  saveDecisionModelConfiguration: vi.fn(),
  tryLockDecisionModelBudget: vi.fn(),
}))

vi.mock("../../../integrations/prisma/index.ts", () => ({
  prisma: {
    $transaction: (operation: (transaction: object) => unknown) => operation({}),
  },
}))
vi.mock(
  "../../../repositories/decision-model-configurations/get-decision-model-overview/index.ts",
  () => ({ getDecisionModelOverview: repositoryMocks.getDecisionModelOverview }),
)
vi.mock("../../../repositories/memberships/is-effective-administrator/index.ts", () => ({
  isEffectiveAdministrator: repositoryMocks.isEffectiveAdministrator,
}))
vi.mock("../../../repositories/prototype-index/find-active-repository/index.ts", () => ({
  findActiveRepository: repositoryMocks.findActiveRepository,
}))
vi.mock(
  "../../../repositories/repository-access/lock-repository-administrator-authority/index.ts",
  () => ({
    lockRepositoryAdministratorAuthority: repositoryMocks.lockRepositoryAdministratorAuthority,
  }),
)
vi.mock(
  "../../../repositories/repository-access/lock-repository-administrator-session/index.ts",
  () => ({
    lockRepositoryAdministratorSession: repositoryMocks.lockRepositoryAdministratorSession,
  }),
)
vi.mock(
  "../../../repositories/decision-model-configurations/save-decision-model-configuration/index.ts",
  () => ({ saveDecisionModelConfiguration: repositoryMocks.saveDecisionModelConfiguration }),
)
vi.mock(
  "../../../repositories/decision-model-configurations/try-lock-decision-model-budget/index.ts",
  () => ({ tryLockDecisionModelBudget: repositoryMocks.tryLockDecisionModelBudget }),
)

const repositoryId = "11111111-2222-4333-8444-555555555555"
const membershipId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const candidateId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

function dependencies(role: "MEMBER" | "ADMINISTRATOR"): DecisionModelRouteDependencies {
  return {
    applicationOrigin: "http://127.0.0.1:5173",
    currentSession: {
      restore: vi.fn().mockResolvedValue({
        membershipId,
        userId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        provider: "github",
        login: "mona",
        name: "Mona",
        role,
      }),
    },
    getOverview: vi.fn().mockResolvedValue({ configuration: null }),
    saveSettings: vi.fn().mockResolvedValue({ generation: 1 }),
    requestTraining: vi.fn().mockResolvedValue({
      created: true,
      job: {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        state: "queued",
        runtimeJobId: null,
        candidateRuntimeId: null,
        failureCode: null,
        createdAt: "2026-11-18T12:00:00.000Z",
      },
    }),
    getTrainingJob: vi.fn(),
    cancelTraining: vi.fn(),
    rejectCandidate: vi.fn(),
    promote: vi.fn(),
    rollback: vi.fn(),
    evaluateBuild: vi.fn(),
    withdrawTrainingData: vi.fn(),
  }
}

async function withApp(
  decisionModels: DecisionModelRouteDependencies,
  operation: (baseUrl: string) => Promise<void>,
) {
  const server = createServer(createApp({ decisionModels }))
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    const { port } = server.address() as AddressInfo
    await operation(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
}

describe("decision-model routes", () => {
  it("does not expose control-plane state without repository administration", async () => {
    const getOverview = vi
      .fn()
      .mockRejectedValue(
        new DecisionModelError(
          403,
          "access_denied",
          "Repository administrator access is required.",
        ),
      )
    const deps = { ...dependencies("MEMBER"), getOverview }

    await withApp(deps, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/repositories/${repositoryId}/decision-model`, {
        headers: { cookie: "hub_session=current-session" },
      })

      expect(response.status).toBe(403)
      expect(getOverview).toHaveBeenCalledWith({
        repositoryId,
        actorMembershipId: membershipId,
      })
    })
  })

  it("passes bounded repository settings to the administrator contract", async () => {
    const saveSettings = vi.fn().mockResolvedValue({ generation: 1 })
    const deps = { ...dependencies("ADMINISTRATOR"), saveSettings }

    await withApp(deps, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/repositories/${repositoryId}/decision-model`, {
        method: "PATCH",
        headers: {
          cookie: "hub_session=current-session",
          "content-type": "application/json",
          origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          enabled: true,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          monthlyBudgetCredits: "10",
        }),
      })

      expect(response.status).toBe(200)
      expect(saveSettings).toHaveBeenCalledWith({
        sessionDigest: hashAuthenticationValue("current-session"),
        repositoryId,
        actorMembershipId: membershipId,
        settings: {
          enabled: true,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          monthlyBudgetCredits: "10",
        },
      })
    })
  })

  it("binds a training request to the settings generation the administrator confirmed", async () => {
    const requestTraining = vi.fn().mockResolvedValue({
      created: true,
      job: {
        id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        state: "queued",
        runtimeJobId: null,
        candidateRuntimeId: null,
        failureCode: null,
        createdAt: "2026-11-18T12:00:00.000Z",
      },
    })
    const deps = { ...dependencies("ADMINISTRATOR"), requestTraining }

    await withApp(deps, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/repositories/${repositoryId}/decision-model/training-jobs`,
        {
          method: "POST",
          headers: {
            cookie: "hub_session=current-session",
            "content-type": "application/json",
            origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({
            idempotencyKey: "confirmed-training",
            expectedConfigurationGeneration: 3,
          }),
        },
      )

      expect(response.status).toBe(202)
      expect(requestTraining).toHaveBeenCalledWith({
        sessionDigest: hashAuthenticationValue("current-session"),
        repositoryId,
        actorMembershipId: membershipId,
        idempotencyKey: "confirmed-training",
        expectedConfigurationGeneration: 3,
      })
    })
  })

  it("returns authoritative decision-model overview fields without reshaping them", async () => {
    const overview = {
      preflight: {
        counts: { prototypes: 2, builds: 5, screenshots: 11, questions: 7, samples: 43 },
        warnings: [
          {
            code: "missing_repeatable_reviews",
            message: "Three screenshots do not have repeatable review outcomes.",
            count: 3,
          },
        ],
      },
      configuration: null,
      jobs: [],
      candidates: [
        {
          id: candidateId,
          runtimeCandidateId: "runtime-candidate-2",
          baselineMeanReward: "0.55",
          candidateMeanReward: "0.70",
          meanRewardDelta: "0.15",
          baselineCalibrationError: "0.20",
          candidateCalibrationError: "0.12",
          calibrationErrorDelta: "-0.08",
          learningMetrics: [
            {
              learningId: "learning-gain",
              baselineBalancedAccuracy: 0.5,
              candidateBalancedAccuracy: 0.75,
              delta: 0.25,
              direction: "gain",
            },
          ],
          durationSeconds: 125,
          usage: [
            {
              connector: "customer-gpu",
              kind: "training_credits",
              quantity: 123.45,
              unit: "credits",
              cost: 8.9,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
          rejection: null,
        },
      ],
      promotion: {
        candidateId,
        runtimeCandidateId: "runtime-candidate-2",
        generation: 3,
        operation: "promote",
        rollbackAvailable: true,
      },
      promotionHistory: [
        {
          candidateId,
          runtimeCandidateId: "runtime-candidate-2",
          previousCandidateId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          previousRuntimeCandidateId: "runtime-candidate-1",
          generation: 3,
          operation: "promote",
          createdAt: "2026-11-18T12:10:00.000Z",
        },
      ],
      evaluations: [
        {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          model: {
            id: candidateId,
            runtimeCandidateId: "runtime-candidate-2",
            generation: 3,
          },
          findings: [
            {
              learning: {
                id: "learning-gain",
              },
              route: "/settings/profile",
              views: [
                { viewport: "desktop", theme: "dark" },
                { viewport: "mobile", theme: "light" },
              ],
              followsProbability: 0.82,
              breaksProbability: 0.18,
            },
            {
              learning: { id: "runtime-invented-learning" },
              route: "/settings/profile",
              views: [{ viewport: "desktop", theme: "dark" }],
              followsProbability: 0.5,
              breaksProbability: 0.5,
            },
            {
              learning: { id: "runtime-invented-learning" },
              route: "/settings/profile",
              views: [{ viewport: "desktop", theme: "dark" }],
              followsProbability: 0.5,
              breaksProbability: 0.5,
            },
          ],
          createdAt: "2026-11-18T12:15:00.000Z",
        },
      ],
    }
    const deps = {
      ...dependencies("ADMINISTRATOR"),
      getOverview: vi.fn().mockResolvedValue(overview),
    }

    await withApp(deps, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/repositories/${repositoryId}/decision-model`, {
        headers: { cookie: "hub_session=current-session" },
      })

      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toEqual(overview)
      const currentSession = deps.currentSession as {
        restore: ReturnType<typeof vi.fn>
      }
      expect(currentSession.restore).toHaveBeenCalledTimes(2)
    })
  })

  it("lists persisted runtime duration, history, and findings", async () => {
    repositoryMocks.isEffectiveAdministrator.mockResolvedValue(true)
    repositoryMocks.lockRepositoryAdministratorAuthority.mockResolvedValue(true)
    repositoryMocks.findActiveRepository.mockResolvedValue({ id: repositoryId })
    repositoryMocks.getDecisionModelOverview.mockResolvedValue({
      configuration: null,
      jobs: [],
      candidates: [
        {
          id: candidateId,
          runtimeCandidateId: "runtime-candidate-2",
          tasksetDigest: `sha256:${"a".repeat(64)}`,
          productionEligible: true,
          baselineMeanReward: { toString: () => "0.55" },
          candidateMeanReward: { toString: () => "0.70" },
          meanRewardDelta: { toString: () => "0.15" },
          baselineCalibrationError: { toString: () => "0.20" },
          candidateCalibrationError: { toString: () => "0.12" },
          calibrationErrorDelta: { toString: () => "-0.08" },
          learningMetrics: [],
          durationSeconds: { toNumber: () => 125 },
          usageRecords: [
            {
              connector: "customer-gpu",
              kind: "training_credits",
              quantity: 123.45,
              unit: "credits",
              cost: 8.9,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
          rejectedAt: null,
          rejectedReason: null,
          rejectedByMembershipId: null,
          createdAt: new Date("2026-11-18T12:00:00Z"),
          trainingJob: { backend: "fixture", startedAt: null, finishedAt: null },
        },
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          runtimeCandidateId: "runtime-candidate-running",
          tasksetDigest: `sha256:${"b".repeat(64)}`,
          productionEligible: false,
          baselineMeanReward: null,
          candidateMeanReward: null,
          meanRewardDelta: null,
          baselineCalibrationError: null,
          candidateCalibrationError: null,
          calibrationErrorDelta: null,
          learningMetrics: [],
          durationSeconds: null,
          usageRecords: [],
          rejectedAt: null,
          rejectedReason: null,
          rejectedByMembershipId: null,
          createdAt: new Date("2026-11-18T12:04:00Z"),
          trainingJob: {
            backend: "fixture",
            startedAt: new Date("2026-11-18T12:04:00Z"),
            finishedAt: null,
          },
        },
      ],
      promotion: {
        candidateId,
        candidate: { runtimeCandidateId: "runtime-candidate-2" },
        previousCandidate: { runtimeCandidateId: "runtime-candidate-1", rejectedAt: null },
        previousCandidateId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        runtimeGeneration: 3n,
        operation: "PROMOTE",
        createdAt: new Date("2026-11-18T12:10:00Z"),
      },
      promotions: [
        {
          candidateId,
          candidate: { runtimeCandidateId: "runtime-candidate-2" },
          previousCandidate: { runtimeCandidateId: "runtime-candidate-1" },
          previousCandidateId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          runtimeGeneration: 3n,
          operation: "PROMOTE",
          createdAt: new Date("2026-11-18T12:10:00Z"),
        },
      ],
      evaluationBuilds: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          number: 42,
          prototype: {
            id: "77777777-7777-4777-8777-777777777777",
            name: "Settings",
            branchName: "prototype/settings",
          },
        },
      ],
      evaluations: [
        {
          id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
          buildId: "99999999-9999-4999-8999-999999999999",
          build: { number: 42, prototypeId: "77777777-7777-4777-8777-777777777777" },
          candidateId,
          candidate: { runtimeCandidateId: "runtime-candidate-2" },
          promotionGeneration: 3n,
          summary: {
            findings: [
              {
                learning: {
                  id: "learning-gain",
                },
                route: "/settings/profile",
                views: [{ viewport: "desktop", theme: "dark" }],
                followsProbability: 0.82,
                breaksProbability: 0.18,
              },
            ],
          },
          createdAt: new Date("2026-11-18T12:15:00Z"),
        },
        {
          id: "abababab-abab-4bab-8bab-abababababab",
          buildId: "99999999-9999-4999-8999-999999999999",
          build: { number: 42, prototypeId: "77777777-7777-4777-8777-777777777777" },
          candidateId,
          candidate: { runtimeCandidateId: "runtime-candidate-2" },
          promotionGeneration: 3n,
          summary: {
            findings: Array.from({ length: 101 }, (_, index) => ({
              learning: { id: `runtime-learning-${index}` },
              route: "/settings/profile",
              views: [{ viewport: "desktop", theme: "dark" }],
              followsProbability: 0.5,
              breaksProbability: 0.5,
            })),
          },
          createdAt: new Date("2026-11-18T12:14:00Z"),
        },
      ],
      deletions: [],
    })
    const getAcceptedLearningTexts = vi.fn().mockResolvedValue({
      "learning-gain": "Use the compact navigation on settings pages.",
    })
    const routeDependencies = createDecisionModelRouteDependencies({
      applicationOrigin: "http://127.0.0.1:5173",
      runtimeForRepository: vi.fn(),
      currentSession: dependencies("ADMINISTRATOR").currentSession,
      databaseUrl: "postgresql://unused",
      logger: { child: () => ({}) } as never,
      tasksetSource: {
        preflight: vi.fn().mockResolvedValue({
          counts: { prototypes: 2, builds: 5, screenshots: 11, questions: 7, samples: 43 },
          warnings: [],
        }),
        hasTrainingConsent: vi.fn(),
        getAcceptedLearningTexts,
        listTrainingWithdrawals: vi.fn().mockResolvedValue([]),
        exportTrainingEvidence: vi.fn(),
        readBuildArtifacts: vi.fn(),
        createTaskset: vi.fn(),
      },
      prepareBuildEvaluation: vi.fn(),
    })

    await expect(
      routeDependencies.getOverview({ repositoryId, actorMembershipId: membershipId }),
    ).resolves.toMatchObject({
      candidates: [
        {
          durationSeconds: 125,
          usage: [
            {
              connector: "customer-gpu",
              kind: "training_credits",
              quantity: 123.45,
              unit: "credits",
              cost: 8.9,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
        },
        { durationSeconds: null, usage: [] },
      ],
      promotion: { generation: 3, rollbackAvailable: true },
      promotionHistory: [
        {
          generation: 3,
          runtimeCandidateId: "runtime-candidate-2",
          previousRuntimeCandidateId: "runtime-candidate-1",
          createdAt: "2026-11-18T12:10:00.000Z",
        },
      ],
      evaluationBuilds: [
        {
          id: "99999999-9999-4999-8999-999999999999",
          number: 42,
          prototype: {
            id: "77777777-7777-4777-8777-777777777777",
            name: "Settings",
            branchName: "prototype/settings",
          },
        },
      ],
      evaluations: [
        {
          model: {
            runtimeCandidateId: "runtime-candidate-2",
            generation: 3,
          },
          findings: [
            {
              learning: {
                id: "learning-gain",
                text: "Use the compact navigation on settings pages.",
              },
              route: "/settings/profile",
              views: [{ viewport: "desktop", theme: "dark" }],
            },
          ],
          createdAt: "2026-11-18T12:15:00.000Z",
        },
        {
          id: "abababab-abab-4bab-8bab-abababababab",
          findingsAvailable: false,
          findings: [],
        },
      ],
    })
    expect(getAcceptedLearningTexts).toHaveBeenCalledOnce()
    expect(repositoryMocks.lockRepositoryAdministratorAuthority).toHaveBeenCalledTimes(2)
  })

  it("passes a bounded rejection reason to the persisted candidate contract", async () => {
    const rejectCandidate = vi.fn().mockResolvedValue({
      id: candidateId,
      rejectedAt: "2026-11-18T12:05:00.000Z",
    })
    const deps = { ...dependencies("ADMINISTRATOR"), rejectCandidate }

    await withApp(deps, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/api/repositories/${repositoryId}/decision-model/candidates/${candidateId}/rejection`,
        {
          method: "POST",
          headers: {
            cookie: "hub_session=current-session",
            "content-type": "application/json",
            origin: "http://127.0.0.1:5173",
          },
          body: JSON.stringify({ reason: "Held-out reward regressed." }),
        },
      )

      expect(response.status).toBe(200)
      expect(rejectCandidate).toHaveBeenCalledWith({
        sessionDigest: hashAuthenticationValue("current-session"),
        repositoryId,
        actorMembershipId: membershipId,
        candidateId,
        reason: "Held-out reward regressed.",
      })
    })
  })

  it("does not save settings when the requesting session has ended", async () => {
    repositoryMocks.lockRepositoryAdministratorAuthority.mockResolvedValue(true)
    repositoryMocks.lockRepositoryAdministratorSession.mockResolvedValue(false)
    const routeDependencies = createDecisionModelRouteDependencies({
      applicationOrigin: "http://127.0.0.1:5173",
      currentSession: dependencies("ADMINISTRATOR").currentSession,
      databaseUrl: "postgresql://unused",
      logger: createLogger({ level: "silent" }),
      runtimeForRepository: vi.fn(),
      tasksetSource: {
        preflight: vi.fn(),
        hasTrainingConsent: vi.fn(),
        getAcceptedLearningTexts: vi.fn(),
        listTrainingWithdrawals: vi.fn(),
        exportTrainingEvidence: vi.fn(),
        readBuildArtifacts: vi.fn(),
        createTaskset: vi.fn(),
      },
      prepareBuildEvaluation: vi.fn(),
    })

    await expect(
      routeDependencies.saveSettings({
        repositoryId,
        actorMembershipId: membershipId,
        sessionDigest: "ended-session",
        settings: {
          enabled: true,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          monthlyBudgetCredits: "10",
        },
      }),
    ).rejects.toMatchObject({ code: "access_denied" })
    expect(repositoryMocks.lockRepositoryAdministratorSession).toHaveBeenCalledWith(
      expect.anything(),
      { membershipId, repositoryId, sessionDigest: "ended-session" },
    )
    expect(repositoryMocks.saveDecisionModelConfiguration).not.toHaveBeenCalled()
  })
  it("does not save settings while the repository budget is held", async () => {
    repositoryMocks.lockRepositoryAdministratorSession.mockResolvedValue(true)
    repositoryMocks.tryLockDecisionModelBudget.mockResolvedValue(false)
    const routeDependencies = createDecisionModelRouteDependencies({
      applicationOrigin: "http://127.0.0.1:5173",
      currentSession: dependencies("ADMINISTRATOR").currentSession,
      databaseUrl: "postgresql://unused",
      logger: createLogger({ level: "silent" }),
      runtimeForRepository: vi.fn(),
      tasksetSource: {
        preflight: vi.fn(),
        hasTrainingConsent: vi.fn(),
        getAcceptedLearningTexts: vi.fn(),
        listTrainingWithdrawals: vi.fn(),
        exportTrainingEvidence: vi.fn(),
        readBuildArtifacts: vi.fn(),
        createTaskset: vi.fn(),
      },
      prepareBuildEvaluation: vi.fn(),
    })

    await expect(
      routeDependencies.saveSettings({
        repositoryId,
        actorMembershipId: membershipId,
        sessionDigest: "current-session",
        settings: {
          enabled: false,
          backend: "fixture",
          maxUpdates: 8,
          maxSeconds: 300,
          monthlyBudgetCredits: "1",
        },
      }),
    ).rejects.toMatchObject({ code: "control_busy" })
    expect(repositoryMocks.tryLockDecisionModelBudget).toHaveBeenCalledWith(
      expect.anything(),
      repositoryId,
    )
    expect(
      repositoryMocks.lockRepositoryAdministratorSession.mock.invocationCallOrder[0],
    ).toBeLessThan(repositoryMocks.tryLockDecisionModelBudget.mock.invocationCallOrder[0]!)
    expect(repositoryMocks.saveDecisionModelConfiguration).not.toHaveBeenCalled()
  })
})
