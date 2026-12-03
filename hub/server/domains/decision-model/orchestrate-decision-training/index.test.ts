import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import type { DecisionModelDependencies, DecisionTrainingJobRecord } from "../types"
import type {
  DecisionRuntimeClient,
  DecisionRuntimeEvaluation,
  DecisionRuntimePromotion,
} from "../../../integrations/decision-runtime/create-decision-runtime-client/types"
import { DecisionRuntimeError } from "../../../integrations/decision-runtime/create-decision-runtime-client/errors"
import { cancelDecisionTraining } from "../cancel-decision-training"
import { evaluateBuildWithDecisionModel } from "../evaluate-build-with-decision-model"
import { preflightDecisionTaskset } from "../preflight-decision-taskset"
import { prepareDecisionTaskset } from "../prepare-decision-taskset"
import { processDecisionTrainingJob } from "../process-decision-training-job"
import { promoteDecisionCandidate } from "../promote-decision-candidate"
import { rejectDecisionCandidate } from "../reject-decision-candidate"
import { requestDecisionTraining } from "../request-decision-training"
import { rollbackDecisionCandidate } from "../rollback-decision-candidate"

const repositoryId = "11111111-1111-4111-8111-111111111111"
const membershipId = "22222222-2222-4222-8222-222222222222"
const jobId = "33333333-3333-4333-8333-333333333333"
const buildId = "44444444-4444-4444-8444-444444444444"
const tasksetDigest = `sha256:${"a".repeat(64)}`
const questionDigest = `sha256:${"b".repeat(64)}`
const exportDigest = `sha256:${"c".repeat(64)}`
const buildSetDigest = `sha256:${"d".repeat(64)}`
function currentQuestions<Result>(
  send: (verify: () => Promise<void>, assertEligible: () => void) => Promise<Result>,
) {
  return send(
    () => Promise.resolve(),
    () => {},
  )
}
const tasksetUpload = {
  schemaVersion: "replica.decision-taskset-upload/v1" as const,
  manifest: { questionDigest },
  tasks: [{ id: "task-1" }],
  images: [
    {
      path: "screenshots/home.png",
      mediaType: "image/png",
      digest: `sha256:${"f".repeat(64)}`,
      dataBase64: "AQID",
    },
  ],
}

function job(overrides: Partial<DecisionTrainingJobRecord> = {}): DecisionTrainingJobRecord {
  return {
    id: jobId,
    repositoryId,
    requestedByMembershipId: membershipId,
    idempotencyKey: "repository-1:training-1",
    runtimeJobId: null,
    runtimeTasksetId: null,
    configurationGeneration: 3,
    state: "QUEUED",
    backend: "customer-gpu",
    maxUpdates: 500,
    maxSeconds: 1_800,
    budgetCredits: "100",
    consentGrantId: "consent-1",
    trainingExportId: "export-1",
    evidenceDigest: `sha256:${"9".repeat(64)}`,
    exportDigest,
    repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
    questionDigest,
    buildSetDigest,
    tasksetDigest,
    candidateRuntimeId: null,
    failureCode: null,
    createdAt: new Date("2026-11-18T12:00:00Z"),
    finishedAt: null,
    ...overrides,
  }
}

function dependencies(
  overrides: Partial<DecisionModelDependencies> = {},
): DecisionModelDependencies & { runtime: DecisionRuntimeClient } {
  const base: DecisionModelDependencies & { runtime: DecisionRuntimeClient } = {
    authorization: {
      requireRepositoryAdministrator: vi.fn().mockResolvedValue(undefined),
    },
    now: () => new Date("2026-11-18T12:00:00Z"),
    withControlLock: (operation) => operation(new AbortController().signal),
    withRepositoryBudgetLock: (_repositoryId, operation) => operation(new AbortController().signal),
    dispatchAuthorizedRuntimeRequest: async (_authority, send, guard) => {
      await guard?.verify?.()
      return send()
    },
    preflightTaskset: vi.fn().mockResolvedValue({
      counts: { prototypes: 0, builds: 0, screenshots: 0, questions: 0, samples: 0 },
      warnings: [],
    }),
    hasTrainingConsent: vi.fn().mockResolvedValue(true),
    prepareBuildEvaluation: vi.fn().mockResolvedValue({
      state: {},
      images: [],
      questions: {},
      route: "/",
      views: [],
      questionDigest,
      withCurrentQuestions: currentQuestions,
      screenshotSetDigest: buildSetDigest,
    }),
    prepareTaskset: vi.fn().mockResolvedValue({
      upload: tasksetUpload,
      consentGrantId: "consent-1",
      trainingExportId: "export-1",
      evidenceDigest: `sha256:${"9".repeat(64)}`,
      exportDigest,
      repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
      questionDigest,
      buildSetDigest,
      tasksetDigest,
    }),
    runtime: {
      transferTaskset: vi.fn(),
      submitTraining: vi.fn(),
      getTrainingJob: vi.fn(),
      cancelTrainingJob: vi.fn(),
      getCandidate: vi.fn(),
      getPromotion: vi.fn(),
      promote: vi.fn(),
      rollback: vi.fn(),
      evaluate: vi.fn(),
    },
    store: {
      getConfiguration: vi.fn().mockResolvedValue({
        enabled: true,
        backend: "customer-gpu",
        maxUpdates: 500,
        maxSeconds: 1_800,
        monthlyBudgetCredits: "100",
        generation: 3,
      }),
      getMonthlyUsageCredits: vi.fn().mockResolvedValue("0"),
      getMonthlyCommittedCredits: vi.fn().mockResolvedValue("0"),
      createOrGetJob: vi.fn(),
      getJob: vi.fn(),
      markJobSubmitted: vi.fn(),
      markJobSubmitting: vi.fn().mockResolvedValue(job({ state: "SUBMITTING" })),
      requestCancellation: vi.fn(),
      completeAdministratorCancellation: vi.fn(),
      updateJobState: vi.fn(),
      completeJobWithCandidate: vi.fn(),
      getCandidate: vi.fn().mockResolvedValue({ consentGrantId: "consent-1" }),
      rejectCandidate: vi.fn(),
      getPromotion: vi.fn(),
      savePromotion: vi.fn(),
      saveBuildEvaluation: vi.fn(),
    },
  }
  return { ...base, ...overrides, runtime: overrides.runtime ?? base.runtime }
}

function sha256(bytes: Uint8Array) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`
}

describe("decision training orchestration", () => {
  it("returns the existing job for a repeated idempotency key", async () => {
    const existing = job()
    const createOrGetJob = vi
      .fn()
      .mockResolvedValueOnce({ created: true, job: existing })
      .mockResolvedValueOnce({ created: false, job: existing })
    const deps = dependencies({
      store: { ...dependencies().store, createOrGetJob },
    })

    const input = {
      repositoryId,
      actorMembershipId: membershipId,
      idempotencyKey: "repository-1:training-1",
      expectedConfigurationGeneration: 3,
    }

    await expect(requestDecisionTraining(input, deps)).resolves.toEqual({
      created: true,
      job: existing,
    })
    await expect(requestDecisionTraining(input, deps)).resolves.toEqual({
      created: false,
      job: existing,
    })

    expect(createOrGetJob).toHaveBeenCalledTimes(2)
    expect(createOrGetJob).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ idempotencyKey: "repository-1:training-1" }),
    )
  })

  it("returns an existing request before rechecking mutable creation preconditions", async () => {
    const existing = job({ state: "SUBMITTED", runtimeJobId: "runtime-job-1" })
    const prepareTaskset = vi.fn()
    const getConfiguration = vi.fn()
    const deps = dependencies({
      prepareTaskset,
      store: {
        ...dependencies().store,
        getJobByIdempotencyKey: vi.fn().mockResolvedValue(existing),
        getConfiguration,
      },
    })

    await expect(
      requestDecisionTraining(
        {
          repositoryId,
          actorMembershipId: membershipId,
          idempotencyKey: existing.idempotencyKey,
          expectedConfigurationGeneration: 3,
        },
        deps,
      ),
    ).resolves.toEqual({ created: false, job: existing })
    expect(getConfiguration).not.toHaveBeenCalled()
    expect(prepareTaskset).not.toHaveBeenCalled()
  })

  it("rejects a new request when the confirmed settings generation changed", async () => {
    const prepareTaskset = vi.fn()
    const createOrGetJob = vi.fn()
    const deps = dependencies({
      prepareTaskset,
      store: { ...dependencies().store, createOrGetJob },
    })

    await expect(
      requestDecisionTraining(
        {
          repositoryId,
          actorMembershipId: membershipId,
          idempotencyKey: "stale-settings",
          expectedConfigurationGeneration: 2,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "configuration_stale" })

    expect(prepareTaskset).not.toHaveBeenCalled()
    expect(createOrGetJob).not.toHaveBeenCalled()
  })

  it("rejects training when the repository has reached its explicit budget", async () => {
    const prepareTaskset = vi.fn()
    const createOrGetJob = vi.fn()
    const deps = dependencies({
      prepareTaskset,
      store: {
        ...dependencies().store,
        createOrGetJob,
        getMonthlyUsageCredits: vi.fn().mockResolvedValue("100"),
      },
    })

    await expect(
      requestDecisionTraining(
        {
          repositoryId,
          actorMembershipId: membershipId,
          idempotencyKey: "budgeted-request",
          expectedConfigurationGeneration: 3,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "budget_exceeded" })

    expect(prepareTaskset).not.toHaveBeenCalled()
    expect(createOrGetJob).not.toHaveBeenCalled()
  })

  it("pins consent, export, repeatable review, Build, question, and taskset digests", async () => {
    const trainingExport = new TextEncoder().encode("review outcomes")
    const builds = new TextEncoder().encode("screenshots and artifact boundaries")
    const repeatableReviewSnapshotDigest = `sha256:${"e".repeat(64)}`

    const prepared = await prepareDecisionTaskset(
      { repositoryId, actorMembershipId: membershipId },
      {
        preflight: vi.fn(),
        hasTrainingConsent: vi.fn(),
        getAcceptedLearningTexts: vi.fn(),
        listTrainingWithdrawals: vi.fn(),
        exportTrainingEvidence: vi.fn().mockResolvedValue({
          bytes: trainingExport,
          consentGrantId: "consent-1",
          digest: sha256(trainingExport),
          repeatableReviewSnapshotDigest,
        }),
        readBuildArtifacts: vi.fn().mockResolvedValue({
          bytes: builds,
          digest: sha256(builds),
          complete: true,
        }),
        createTaskset: vi.fn().mockResolvedValue({
          upload: tasksetUpload,
          questionDigest,
          tasksetDigest,
        }),
      },
    )

    expect(prepared).toMatchObject({
      consentGrantId: "consent-1",
      exportDigest: sha256(trainingExport),
      repeatableReviewSnapshotDigest,
      buildSetDigest: sha256(builds),
      questionDigest,
      tasksetDigest,
      upload: tasksetUpload,
    })
  })

  it("returns exact taskset-source preflight counts and warnings without fallback values", async () => {
    const preflight = {
      counts: {
        prototypes: 2,
        builds: 5,
        screenshots: 11,
        questions: 7,
        samples: 43,
      },
      warnings: [
        {
          code: "missing_repeatable_reviews",
          message: "Three screenshots do not have repeatable review outcomes.",
          count: 3,
        },
        {
          code: "single_theme",
          message: "The taskset covers only one theme.",
        },
      ],
    }
    const source = {
      preflight: vi.fn().mockResolvedValue(preflight),
      exportTrainingEvidence: vi.fn(),
      readBuildArtifacts: vi.fn(),
      createTaskset: vi.fn(),
    }

    await expect(
      preflightDecisionTaskset({ repositoryId, actorMembershipId: membershipId }, source),
    ).resolves.toEqual(preflight)
    expect(source.preflight).toHaveBeenCalledWith({
      repositoryId,
      actorMembershipId: membershipId,
    })
  })

  it.each([
    ["tasksetDigest", `sha256:${"1".repeat(64)}`],
    ["questionDigest", `sha256:${"2".repeat(64)}`],
    ["exportDigest", `sha256:${"3".repeat(64)}`],
    ["buildSetDigest", `sha256:${"4".repeat(64)}`],
    ["repeatableReviewSnapshotDigest", `sha256:${"8".repeat(64)}`],
  ] as const)("fails before transfer when the pinned %s drifts", async (field, changedValue) => {
    const updateJobState = vi
      .fn()
      .mockImplementation(
        (input: { state: DecisionTrainingJobRecord["state"]; failureCode?: string }) =>
          Promise.resolve(job({ state: input.state })),
      )
    const transferTaskset = vi.fn()
    const deps = dependencies({
      prepareTaskset: vi.fn().mockResolvedValue({
        upload: tasksetUpload,
        consentGrantId: "consent-1",
        exportDigest,
        repeatableReviewSnapshotDigest: `sha256:${"e".repeat(64)}`,
        questionDigest,
        buildSetDigest,
        tasksetDigest,
        [field]: changedValue,
      }),
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        updateJobState,
      },
      runtime: { ...dependencies().runtime, transferTaskset },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "FAILED" },
    })

    expect(transferTaskset).not.toHaveBeenCalled()
    expect(updateJobState).toHaveBeenCalledWith({
      jobId,
      state: "FAILED",
      failureCode: "taskset_drift",
      audit: {
        actorMembershipId: membershipId,
        outcome: "failed",
        reason: "taskset_drift",
        repositoryId,
      },
    })
  })

  it("releases credits when deletion revokes a job before any attempt claims it", async () => {
    const markJobSubmitting = vi.fn()
    const transferTaskset = vi.fn()
    const updateJobState = vi
      .fn()
      .mockImplementation(
        (input: { state: DecisionTrainingJobRecord["state"]; failureCode?: string }) =>
          Promise.resolve(job({ state: input.state, failureCode: input.failureCode ?? null })),
      )
    const deps = dependencies({
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        isTasksetRevoked: vi.fn().mockResolvedValue(true),
        markJobSubmitting,
        updateJobState,
      },
      runtime: { ...dependencies().runtime, transferTaskset },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "CANCELLED", failureCode: "deletion_revoked" },
    })
    expect(updateJobState).toHaveBeenCalledWith(
      expect.objectContaining({ state: "CANCELLED", expectedStates: ["QUEUED"], zeroUsage: true }),
    )
    expect(markJobSubmitting).not.toHaveBeenCalled()
    expect(transferTaskset).not.toHaveBeenCalled()
  })

  it("keeps credits when another attempt claims a revoked job first", async () => {
    const markJobSubmitting = vi.fn()
    const transferTaskset = vi.fn()
    const deps = dependencies({
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        isTasksetRevoked: vi.fn().mockResolvedValue(true),
        markJobSubmitting,
        updateJobState: vi.fn().mockResolvedValue(job({ state: "SUBMITTING" })),
      },
      runtime: { ...dependencies().runtime, transferTaskset },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: false,
      job: { state: "SUBMITTING" },
    })
    expect(markJobSubmitting).not.toHaveBeenCalled()
    expect(transferTaskset).not.toHaveBeenCalled()
  })

  it("leaves a retried submission's revocation to the reservation-keeping failure path", async () => {
    const updateJobState = vi.fn()
    const deps = dependencies({
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job({ state: "SUBMITTING" })),
        isTasksetRevoked: vi.fn().mockResolvedValue(true),
        updateJobState,
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).rejects.toMatchObject({
      code: "deletion_revoked",
    })
    expect(updateJobState).not.toHaveBeenCalled()
  })

  it("cancels a runtime job when Hub cancellation wins the submission race", async () => {
    const cancelTrainingJob = vi.fn().mockResolvedValue({
      id: "runtime-job-1",
      state: "cancelled",
      tasksetDigest,
      usage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 1.5,
          unit: "credits",
          cost: 0.15,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
    })
    const getTrainingJob = vi.fn()
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        transferTaskset: vi.fn().mockResolvedValue({
          reference: "taskset:runtime-taskset-1",
          tasksetDigest,
        }),
        submitTraining: vi.fn().mockResolvedValue({
          id: "runtime-job-1",
          state: "queued",
          tasksetDigest,
        }),
        cancelTrainingJob,
        getTrainingJob,
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        markJobSubmitted: vi.fn().mockResolvedValue(job({ state: "CANCEL_REQUESTED" })),
        updateJobState: vi.fn().mockResolvedValue(job({ state: "CANCELLED" })),
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "CANCELLED" },
    })

    expect(cancelTrainingJob).toHaveBeenCalledWith({
      id: "runtime-job-1",
      idempotencyKey: `cancel:${jobId}`,
    })
    expect(getTrainingJob).not.toHaveBeenCalled()
  })

  it("fails before submission when taskset transfer stores different bytes", async () => {
    const submitTraining = vi.fn()
    const updateJobState = vi.fn().mockResolvedValue(job({ state: "FAILED" }))
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        transferTaskset: vi.fn().mockResolvedValue({
          id: "runtime-taskset-1",
          tasksetDigest: `sha256:${"9".repeat(64)}`,
        }),
        submitTraining,
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        updateJobState,
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "FAILED" },
    })

    expect(submitTraining).not.toHaveBeenCalled()
    expect(updateJobState).toHaveBeenCalledWith(
      expect.objectContaining({ state: "FAILED", failureCode: "taskset_drift" }),
    )
  })

  it("persists absolute and per-learning candidate evidence with exact usage and cost", async () => {
    const submitted = job({
      state: "RUNNING",
      runtimeJobId: "runtime-job-1",
      runtimeTasksetId: "runtime-taskset-1",
    })

    const completeJobWithCandidate = vi.fn().mockResolvedValue({
      candidate: {
        id: "candidate-1",
        repositoryId,
        runtimeCandidateId: "runtime-candidate-1",
        tasksetDigest,
        rejectedAt: null,
      },
      job: job({ state: "SUCCEEDED" }),
    })
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        getTrainingJob: vi.fn().mockResolvedValue({
          id: "runtime-job-1",
          state: "succeeded",
          tasksetDigest,
          candidateId: "runtime-candidate-1",
          startedAt: "2026-11-18T12:00:00.000Z",
          completedAt: "2026-11-18T12:02:05.000Z",
          usage: [
            {
              connector: "customer-gpu",
              kind: "training_credits",
              quantity: 12,
              unit: "credits",
              cost: 1.2,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
        }),
        getCandidate: vi.fn().mockResolvedValue({
          id: "runtime-candidate-1",
          tasksetDigest,
          manifestDigest: `sha256:${"5".repeat(64)}`,
          evaluationDigest: `sha256:${"6".repeat(64)}`,
          productionEligible: true,
          evidence: {
            baselineMeanReward: 0.61,
            candidateMeanReward: 0.81,
            meanRewardDelta: 0.2,
            baselineCalibrationError: 0.19,
            candidateCalibrationError: 0.09,
            calibrationErrorDelta: -0.1,
            learningMetrics: [
              {
                learningId: "learning-gain",
                baselineBalancedAccuracy: 0.5,
                candidateBalancedAccuracy: 0.8,
                delta: 0.3,
                direction: "gain",
              },
              {
                learningId: "learning-regression",
                baselineBalancedAccuracy: 0.9,
                candidateBalancedAccuracy: 0.7,
                delta: -0.2,
                direction: "regression",
              },
            ],
          },
          usage: [
            {
              connector: "customer-gpu",
              kind: "training_credits",
              quantity: 20.25,
              unit: "credits",
              cost: 3.75,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
        }),
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(submitted),
        completeJobWithCandidate,
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "SUCCEEDED" },
    })

    expect(completeJobWithCandidate).toHaveBeenCalledWith({
      repositoryId,
      trainingJobId: jobId,
      runtimeCandidateId: "runtime-candidate-1",
      tasksetDigest,
      manifestDigest: `sha256:${"5".repeat(64)}`,
      evaluationDigest: `sha256:${"6".repeat(64)}`,
      productionEligible: true,
      baselineMeanReward: 0.61,
      candidateMeanReward: 0.81,
      meanRewardDelta: 0.2,
      baselineCalibrationError: 0.19,
      candidateCalibrationError: 0.09,
      calibrationErrorDelta: -0.1,
      learningMetrics: [
        {
          learningId: "learning-gain",
          baselineBalancedAccuracy: 0.5,
          candidateBalancedAccuracy: 0.8,
          delta: 0.3,
          direction: "gain",
        },
        {
          learningId: "learning-regression",
          baselineBalancedAccuracy: 0.9,
          candidateBalancedAccuracy: 0.7,
          delta: -0.2,
          direction: "regression",
        },
      ],
      durationSeconds: 125,
      usage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 20.25,
          unit: "credits",
          cost: 3.75,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
      jobUsage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 12,
          unit: "credits",
          cost: 1.2,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
      actorMembershipId: membershipId,
    })
  })

  it("lets a submitted job finish under its pinned settings", async () => {
    const getConfiguration = vi.fn()
    const updateJobState = vi.fn().mockResolvedValue(job({ state: "RUNNING" }))
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        getTrainingJob: vi.fn().mockResolvedValue({
          id: "runtime-job-1",
          state: "running",
          tasksetDigest,
        }),
      },
      store: {
        ...dependencies().store,
        getConfiguration,
        getJob: vi.fn().mockResolvedValue(
          job({
            state: "SUBMITTED",
            runtimeJobId: "runtime-job-1",
            runtimeTasksetId: "taskset:runtime",
          }),
        ),
        updateJobState,
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: false,
      job: { state: "RUNNING" },
    })
    expect(getConfiguration).not.toHaveBeenCalled()
  })

  it("cancels submitted work when training consent is withdrawn", async () => {
    const getTrainingJob = vi.fn()
    const getCandidate = vi.fn()
    const updateJobState = vi.fn().mockResolvedValue(job({ state: "CANCELLED" }))
    const deps = dependencies({
      hasTrainingConsent: vi.fn().mockResolvedValue(false),
      runtime: {
        ...dependencies().runtime,
        cancelTrainingJob: vi.fn().mockResolvedValue({
          id: "runtime-job-1",
          state: "cancelled",
          tasksetDigest,
          usage: [],
        }),
        getTrainingJob,
        getCandidate,
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(
          job({
            state: "RUNNING",
            runtimeJobId: "runtime-job-1",
            runtimeTasksetId: "taskset:runtime",
          }),
        ),
        updateJobState,
      },
    })

    await expect(processDecisionTrainingJob({ repositoryId, jobId }, deps)).resolves.toMatchObject({
      terminal: true,
      job: { state: "CANCELLED" },
    })
    expect(getTrainingJob).not.toHaveBeenCalled()
    expect(getCandidate).not.toHaveBeenCalled()
    expect(updateJobState).toHaveBeenCalledWith(
      expect.objectContaining({
        state: "CANCELLED",
        failureCode: "consent_withdrawn",
        usage: [],
      }),
    )
  })

  it("cancels the runtime job idempotently and records the administrator action", async () => {
    const running = job({ state: "RUNNING", runtimeJobId: "runtime-job-1" })
    const cancelTrainingJob = vi.fn().mockResolvedValue({
      id: "runtime-job-1",
      state: "cancelled",
      tasksetDigest,
      usage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 1.5,
          unit: "credits",
          cost: 0.15,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
    })

    const completeAdministratorCancellation = vi.fn().mockResolvedValue(job({ state: "CANCELLED" }))
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        cancelTrainingJob,
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(running),
        completeAdministratorCancellation,
      },
    })

    await expect(
      cancelDecisionTraining({ repositoryId, jobId, actorMembershipId: membershipId }, deps),
    ).resolves.toMatchObject({ state: "CANCELLED" })

    expect(cancelTrainingJob).toHaveBeenCalledWith(
      expect.objectContaining({ id: "runtime-job-1", idempotencyKey: `cancel:${jobId}` }),
    )
    expect(completeAdministratorCancellation).toHaveBeenCalledWith({
      jobId,
      actorMembershipId: membershipId,
      repositoryId,
      state: "CANCELLED",
      usage: [
        {
          connector: "customer-gpu",
          kind: "training_credits",
          quantity: 1.5,
          unit: "credits",
          cost: 0.15,
          currency: "USD",
          source: "customer-runtime",
          metadata: {},
        },
      ],
    })
  })

  it.each(["conflict", "succeeded"] as const)(
    "rechecks authority before returning a job reconciled after a %s cancellation",
    async (outcome) => {
      const requireRepositoryAdministrator = vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValue(Object.assign(new Error("Signed out."), { code: "access_denied" }))
      const cancelTrainingJob =
        outcome === "conflict"
          ? vi.fn().mockRejectedValue(new DecisionRuntimeError("conflict", "Already finished."))
          : vi.fn().mockResolvedValue({ id: "runtime-job-1", state: "succeeded", tasksetDigest })
      const deps = dependencies({
        authorization: { requireRepositoryAdministrator },
        runtime: { ...dependencies().runtime, cancelTrainingJob },
        store: {
          ...dependencies().store,
          getJob: vi
            .fn()
            .mockResolvedValueOnce(job({ state: "RUNNING", runtimeJobId: "runtime-job-1" }))
            .mockResolvedValue(job({ state: "SUCCEEDED", runtimeJobId: "runtime-job-1" })),
        },
      })

      await expect(
        cancelDecisionTraining({ repositoryId, jobId, actorMembershipId: membershipId }, deps),
      ).rejects.toMatchObject({ code: "access_denied" })
      expect(requireRepositoryAdministrator).toHaveBeenCalledTimes(2)
    },
  )

  it("cancels a queued job without contacting the runtime", async () => {
    const cancelTrainingJob = vi.fn()
    const requestCancellation = vi.fn().mockResolvedValue({
      terminal: true,
      job: job({ state: "CANCELLED" }),
    })
    const deps = dependencies({
      runtime: { ...dependencies().runtime, cancelTrainingJob },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job()),
        requestCancellation,
      },
    })

    await expect(
      cancelDecisionTraining({ repositoryId, jobId, actorMembershipId: membershipId }, deps),
    ).resolves.toMatchObject({ state: "CANCELLED" })
    expect(requestCancellation).toHaveBeenCalledWith({
      jobId,
      actorMembershipId: membershipId,
      repositoryId,
    })
    expect(cancelTrainingJob).not.toHaveBeenCalled()
  })

  it("rejects promotion when the runtime generation changed after Hub's read", async () => {
    const promote = vi.fn()
    const savePromotion = vi.fn()
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        promote,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "other-runtime-candidate",
          generation: 5,
        }),
      },
      store: {
        ...dependencies().store,
        getCandidate: vi.fn().mockResolvedValue({
          id: "candidate-1",
          repositoryId,
          runtimeCandidateId: "runtime-candidate-1",
          tasksetDigest,
        }),
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-0",
          runtimeCandidateId: "runtime-candidate-0",
          previousCandidateId: null,
          previousRuntimeCandidateId: null,
          runtimeGeneration: 4,
        }),
        savePromotion,
      },
    })

    await expect(
      promoteDecisionCandidate(
        {
          repositoryId,
          candidateId: "candidate-1",
          actorMembershipId: membershipId,
          actorLogin: "mona",
          expectedGeneration: 4,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "promotion_stale" })

    expect(promote).not.toHaveBeenCalled()
    expect(savePromotion).not.toHaveBeenCalled()
  })

  it("persists candidate rejection through the decision-model store", async () => {
    const rejectedAt = new Date("2026-11-18T12:05:00Z")
    const rejectCandidate = vi.fn().mockResolvedValue({
      id: "candidate-1",
      repositoryId,
      runtimeCandidateId: "runtime-candidate-1",
      tasksetDigest,
      rejectedAt,
    })
    const deps = dependencies({
      store: {
        ...dependencies().store,
        getCandidate: vi.fn().mockResolvedValue(null),
        rejectCandidate,
      },
    })

    await expect(
      rejectDecisionCandidate(
        {
          repositoryId,
          candidateId: "candidate-1",
          actorMembershipId: membershipId,
          reason: "Held-out reward regressed.",
        },
        deps,
      ),
    ).resolves.toMatchObject({ rejectedAt })

    expect(rejectCandidate).toHaveBeenCalledWith({
      repositoryId,
      candidateId: "candidate-1",
      rejectedByMembershipId: membershipId,
      reason: "Held-out reward regressed.",
    })
  })

  it("does not call the runtime when a persisted candidate rejection prevents promotion", async () => {
    const promote = vi.fn()
    const getPromotion = vi.fn()
    const savePromotion = vi.fn()
    const deps = dependencies({
      runtime: { ...dependencies().runtime, promote },
      store: {
        ...dependencies().store,
        getCandidate: vi.fn().mockResolvedValue({
          id: "candidate-1",
          repositoryId,
          runtimeCandidateId: "runtime-candidate-1",
          tasksetDigest,
          rejectedAt: new Date("2026-11-18T12:05:00Z"),
        }),
        getPromotion,
        savePromotion,
      },
    })

    await expect(
      promoteDecisionCandidate(
        {
          repositoryId,
          candidateId: "candidate-1",
          actorMembershipId: membershipId,
          actorLogin: "mona",
          expectedGeneration: 4,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "candidate_rejected" })

    expect(getPromotion).not.toHaveBeenCalled()
    expect(promote).not.toHaveBeenCalled()
    expect(savePromotion).not.toHaveBeenCalled()
  })

  it("does not mutate the runtime when the rollback target is rejected", async () => {
    const rollback = vi.fn()
    const getRuntimePromotion = vi.fn()
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        rollback,
        getPromotion: getRuntimePromotion,
      },
      store: {
        ...dependencies().store,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-current",
          runtimeCandidateId: "runtime-current",
          previousCandidateId: "candidate-previous",
          previousRuntimeCandidateId: "runtime-previous",
          runtimeGeneration: 4,
        }),
        getCandidate: vi.fn().mockResolvedValue({
          id: "candidate-previous",
          repositoryId,
          runtimeCandidateId: "runtime-previous",
          tasksetDigest,
          rejectedAt: new Date("2026-11-18T12:05:00Z"),
        }),
      },
    })

    await expect(
      rollbackDecisionCandidate(
        {
          repositoryId,
          actorMembershipId: membershipId,
          actorLogin: "mona",
          expectedGeneration: 4,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "candidate_rejected" })

    expect(getRuntimePromotion).not.toHaveBeenCalled()
    expect(rollback).not.toHaveBeenCalled()
  })

  it("reconciles a runtime promotion that completed before Hub saved it", async () => {
    const promote = vi.fn()
    const savePromotion = vi.fn().mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: "candidate-0",
      previousRuntimeCandidateId: "runtime-candidate-0",
      runtimeGeneration: 5,
    })
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        promote,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "runtime-candidate-1",
          generation: 5,
        }),
      },
      store: {
        ...dependencies().store,
        getCandidate: vi.fn().mockResolvedValue({
          id: "candidate-1",
          repositoryId,
          runtimeCandidateId: "runtime-candidate-1",
          tasksetDigest,
        }),
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-0",
          runtimeCandidateId: "runtime-candidate-0",
          previousCandidateId: null,
          previousRuntimeCandidateId: null,
          runtimeGeneration: 4,
        }),
        savePromotion,
      },
    })

    await expect(
      promoteDecisionCandidate(
        {
          repositoryId,
          candidateId: "candidate-1",
          actorMembershipId: membershipId,
          actorLogin: "mona",
          expectedGeneration: 4,
        },
        deps,
      ),
    ).resolves.toMatchObject({ runtimeGeneration: 5 })

    expect(promote).not.toHaveBeenCalled()
    expect(savePromotion).toHaveBeenCalledWith(
      expect.objectContaining({ candidateId: "candidate-1", runtimeGeneration: 5 }),
    )
  })

  it("requires live authority in the save when it only reconciles a runtime promotion", async () => {
    const savePromotion = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("Signed out."), { code: "access_denied" }))
    const deps = dependencies({
      runtime: {
        ...dependencies().runtime,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "runtime-candidate-1",
          generation: 5,
        }),
      },
      store: {
        ...dependencies().store,
        getCandidate: vi.fn().mockResolvedValue({
          id: "candidate-1",
          repositoryId,
          runtimeCandidateId: "runtime-candidate-1",
          tasksetDigest,
        }),
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-0",
          runtimeCandidateId: "runtime-candidate-0",
          previousCandidateId: null,
          previousRuntimeCandidateId: null,
          runtimeGeneration: 4,
        }),
        savePromotion,
      },
    })

    await expect(
      promoteDecisionCandidate(
        {
          repositoryId,
          candidateId: "candidate-1",
          actorMembershipId: membershipId,
          actorLogin: "mona",
          expectedGeneration: 4,
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: "access_denied" })
    expect(savePromotion).toHaveBeenCalledWith(
      expect.objectContaining({ requireLiveAuthority: true }),
    )
  })

  it.each(["PROMOTE", "ROLLBACK"] as const)(
    "does not %s while a Build evaluation holds the repository budget",
    async (operation) => {
      const busy = new Error("Another decision-model budget operation is still running.")
      const getPromotion = vi.fn()
      const promote = vi.fn()
      const rollback = vi.fn()
      const deps = dependencies({
        withRepositoryBudgetLock: () => Promise.reject(busy),
        runtime: { ...dependencies().runtime, getPromotion, promote, rollback },
      })
      const input = {
        repositoryId,
        actorMembershipId: membershipId,
        actorLogin: "mona",
        expectedGeneration: 4,
      }

      await expect(
        operation === "PROMOTE"
          ? promoteDecisionCandidate({ ...input, candidateId: "candidate-new" }, deps)
          : rollbackDecisionCandidate(input, deps),
      ).rejects.toBe(busy)
      expect(getPromotion).not.toHaveBeenCalled()
      expect(promote).not.toHaveBeenCalled()
      expect(rollback).not.toHaveBeenCalled()
    },
  )

  it.each(["PROMOTE", "ROLLBACK"] as const)(
    "saves a completed %s before denying a session that expired during the runtime call",
    async (operation) => {
      let authorityExpired = false
      let saved = false
      let savedAtRecheck = false
      const denied = new Error("Repository administrator authority was revoked.")
      const requireRepositoryAdministrator = vi.fn().mockImplementation(() => {
        if (authorityExpired) {
          savedAtRecheck = saved
          return Promise.reject(denied)
        }
        return Promise.resolve()
      })
      const deps = dependencies({ authorization: { requireRepositoryAdministrator } })
      const current = {
        candidateId: "candidate-current",
        runtimeCandidateId: "runtime-current",
        previousCandidateId: "candidate-previous",
        previousRuntimeCandidateId: "runtime-previous",
        runtimeGeneration: 4,
      }
      const target = operation === "PROMOTE" ? "candidate-new" : "candidate-previous"
      const runtimeTarget = operation === "PROMOTE" ? "runtime-new" : "runtime-previous"
      vi.spyOn(deps.store, "getCandidate").mockResolvedValue({
        id: target,
        repositoryId,
        runtimeCandidateId: runtimeTarget,
        tasksetDigest,
        rejectedAt: null,
      })
      vi.spyOn(deps.store, "getPromotion").mockResolvedValue(current)
      vi.spyOn(deps.runtime, "getPromotion").mockResolvedValue({
        candidateId: "runtime-current",
        generation: 4,
      })
      const mutate = vi.spyOn(deps.runtime, operation === "PROMOTE" ? "promote" : "rollback")
      mutate.mockImplementation(() => {
        authorityExpired = true
        return Promise.resolve({ candidateId: runtimeTarget, generation: 5 })
      })
      const save = vi.spyOn(deps.store, "savePromotion").mockImplementation(async () => {
        await Promise.resolve()
        saved = true
        return {
          candidateId: target,
          runtimeCandidateId: runtimeTarget,
          previousCandidateId: current.candidateId,
          previousRuntimeCandidateId: current.runtimeCandidateId,
          runtimeGeneration: 5,
        }
      })
      const input = {
        repositoryId,
        actorMembershipId: membershipId,
        actorLogin: "mona",
        expectedGeneration: 4,
      }

      const result =
        operation === "PROMOTE"
          ? promoteDecisionCandidate({ ...input, candidateId: target }, deps)
          : rollbackDecisionCandidate(input, deps)
      await expect(result).rejects.toBe(denied)
      expect(mutate).toHaveBeenCalledOnce()
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({
          repositoryId,
          candidateId: target,
          previousCandidateId: current.candidateId,
          promotedByMembershipId: membershipId,
          runtimeGeneration: 5,
          operation,
        }),
      )
      expect(savedAtRecheck).toBe(true)
    },
  )

  it("does not send a cancellation when authority expires while obtaining runtime credentials", async () => {
    const denied = new Error("Repository administrator authority was revoked.")
    const send = vi.fn()
    const completeAdministratorCancellation = vi.fn()
    const deps = dependencies({
      dispatchAuthorizedRuntimeRequest: (authority) => {
        expect(authority).toEqual({ membershipId, repositoryId })
        return Promise.reject(denied)
      },
      runtime: {
        ...dependencies().runtime,
        cancelTrainingJob: ({ dispatch }) => {
          if (!dispatch)
            return Promise.reject(new Error("Expected an authorized dispatch callback."))
          return dispatch(send)
        },
      },
      store: {
        ...dependencies().store,
        getJob: vi.fn().mockResolvedValue(job({ state: "RUNNING", runtimeJobId: "runtime-job-1" })),
        completeAdministratorCancellation,
      },
    })

    await expect(
      cancelDecisionTraining({ repositoryId, jobId, actorMembershipId: membershipId }, deps),
    ).rejects.toBe(denied)
    expect(send).not.toHaveBeenCalled()
    expect(completeAdministratorCancellation).not.toHaveBeenCalled()
  })

  it.each(["PROMOTE", "ROLLBACK"] as const)(
    "does not send %s when authority expires while obtaining runtime credentials",
    async (operation) => {
      let authorityExpired = false
      let dispatchedAuthority: { membershipId: string; repositoryId: string } | undefined
      const denied = new Error("Repository administrator authority was revoked.")
      const requireRepositoryAdministrator = vi
        .fn()
        .mockImplementation(() => (authorityExpired ? Promise.reject(denied) : Promise.resolve()))
      const deps = dependencies({
        authorization: { requireRepositoryAdministrator },
        dispatchAuthorizedRuntimeRequest: async (authority, send) => {
          dispatchedAuthority = authority
          await requireRepositoryAdministrator()
          return send()
        },
      })
      const target = operation === "PROMOTE" ? "candidate-new" : "candidate-previous"
      const runtimeTarget = operation === "PROMOTE" ? "runtime-new" : "runtime-previous"
      vi.spyOn(deps.store, "getCandidate").mockResolvedValue({
        id: target,
        repositoryId,
        runtimeCandidateId: runtimeTarget,
        tasksetDigest,
        rejectedAt: null,
      })
      vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
        candidateId: "candidate-current",
        runtimeCandidateId: "runtime-current",
        previousCandidateId: "candidate-previous",
        previousRuntimeCandidateId: "runtime-previous",
        runtimeGeneration: 4,
      })
      vi.spyOn(deps.runtime, "getPromotion").mockResolvedValue({
        candidateId: "runtime-current",
        generation: 4,
      })
      const send = vi.fn<() => DecisionRuntimePromotion>()
      function sendThroughDispatch({
        dispatch,
      }: {
        dispatch?: <T>(send: () => T) => Promise<T>
      }): Promise<DecisionRuntimePromotion> {
        authorityExpired = true
        if (!dispatch) return Promise.reject(new Error("Expected an authorized dispatch callback."))
        return dispatch(send)
      }
      const mutate =
        operation === "PROMOTE"
          ? vi.spyOn(deps.runtime, "promote").mockImplementation(sendThroughDispatch)
          : vi.spyOn(deps.runtime, "rollback").mockImplementation(sendThroughDispatch)
      const save = vi.spyOn(deps.store, "savePromotion")
      const input = {
        repositoryId,
        actorMembershipId: membershipId,
        actorLogin: "mona",
        expectedGeneration: 4,
      }

      const result =
        operation === "PROMOTE"
          ? promoteDecisionCandidate({ ...input, candidateId: target }, deps)
          : rollbackDecisionCandidate(input, deps)
      await expect(result).rejects.toBe(denied)
      expect(mutate).toHaveBeenCalledOnce()
      expect(dispatchedAuthority).toEqual({ membershipId, repositoryId })
      expect(send).not.toHaveBeenCalled()
      expect(save).not.toHaveBeenCalled()
    },
  )

  it("does not save a Build evaluation produced by a candidate other than the promoted one", async () => {
    const base = dependencies()
    const saveBuildEvaluation = vi.fn()
    const deps = {
      ...base,
      prepareBuildEvaluation: vi.fn().mockResolvedValue({
        state: { title: "Build" },
        images: ["artifact://screenshot-1"],
        questions: { kind: "replica.questions/v1" },
        route: "/settings/profile",
        views: [{ viewport: "desktop", theme: "dark" }],
        questionDigest,
        withCurrentQuestions: currentQuestions,
        screenshotSetDigest: buildSetDigest,
      }),
      runtime: {
        ...base.runtime,
        evaluate: vi.fn().mockResolvedValue({
          id: "evaluation-1",
          candidateId: "runtime-candidate-2",
          generation: 8,
          responseDigest: `sha256:${"7".repeat(64)}`,
          evaluations: [],
        }),
      },
      store: {
        ...base.store,
        saveBuildEvaluation,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-1",
          runtimeCandidateId: "runtime-candidate-1",
          previousCandidateId: "candidate-0",
          previousRuntimeCandidateId: "runtime-candidate-0",
          runtimeGeneration: 8,
        }),
      },
    }

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toMatchObject({ code: "promotion_stale" })
    expect(saveBuildEvaluation).not.toHaveBeenCalled()
  })

  it("persists page-level Build findings with learning text and the evaluated views", async () => {
    const base = dependencies()
    const saveBuildEvaluation = vi.fn().mockResolvedValue({ id: "evaluation-record-1" })
    const deps = {
      ...base,
      prepareBuildEvaluation: vi.fn().mockResolvedValue({
        state: { title: "Profile settings" },
        images: ["artifact://desktop-dark", "artifact://mobile-light"],
        questions: {
          "learning-1": {
            learning_text: "Use the compact navigation on settings pages.",
          },
        },
        route: "/settings/profile",
        views: [
          { viewport: "desktop", theme: "dark" },
          { viewport: "mobile", theme: "light" },
        ],
        questionDigest,
        withCurrentQuestions: currentQuestions,
        screenshotSetDigest: buildSetDigest,
      }),
      runtime: {
        ...base.runtime,
        evaluate: vi.fn().mockResolvedValue({
          id: "runtime-evaluation-1",
          candidateId: "runtime-candidate-1",
          generation: 8,
          responseDigest: `sha256:${"7".repeat(64)}`,
          evaluations: [
            {
              learningId: "learning-1",
              followsProbability: 0.82,
              breaksProbability: 0.18,
            },
          ],
          usage: [
            {
              connector: "customer-gpu",
              kind: "inference_seconds",
              quantity: 2.5,
              unit: "seconds",
              cost: 0.12,
              currency: "USD",
              source: "customer-runtime",
              metadata: {},
            },
          ],
        }),
      },
      store: {
        ...base.store,
        saveBuildEvaluation,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-1",
          runtimeCandidateId: "runtime-candidate-1",
          previousCandidateId: "candidate-0",
          previousRuntimeCandidateId: "runtime-candidate-0",
          runtimeGeneration: 8,
        }),
      },
    }

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).resolves.toMatchObject({
      id: "evaluation-record-1",
      runtimeEvaluationId: "runtime-evaluation-1",
    })

    expect(saveBuildEvaluation).toHaveBeenCalledWith(
      expect.objectContaining({
        repositoryId,
        buildId,
        candidateId: "candidate-1",
        promotionGeneration: 8,
        runtimeEvaluationId: "runtime-evaluation-1",
        summary: {
          findings: [
            {
              learning: {
                id: "learning-1",
              },
              route: "/settings/profile",
              views: [
                { viewport: "desktop", theme: "dark" },
                { viewport: "mobile", theme: "light" },
              ],
              followsProbability: 0.82,
              breaksProbability: 0.18,
              explanation:
                "Across the submitted captured views, the promoted decision model found the Build at least as likely to follow the learning as break it.",
            },
          ],
        },
        usage: [
          {
            connector: "customer-gpu",
            kind: "inference_seconds",
            quantity: 2.5,
            unit: "seconds",
            cost: 0.12,
            currency: "USD",
            source: "customer-runtime",
            metadata: {},
          },
        ],
      }),
    )
  })

  it("uses the same runtime idempotency key for equivalent Build UUID spellings", async () => {
    const deps = dependencies()
    const canonicalBuildId = "abcdefab-cdef-4abc-8def-abcdefabcdef"
    const evaluate = vi.spyOn(deps.runtime, "evaluate").mockResolvedValue({
      id: "runtime-evaluation-1",
      candidateId: "runtime-candidate-1",
      generation: 8,
      responseDigest: `sha256:${"7".repeat(64)}`,
      evaluations: [],
    })
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    vi.spyOn(deps.store, "saveBuildEvaluation").mockResolvedValue({ id: "evaluation-record-1" })

    for (const id of [
      canonicalBuildId,
      canonicalBuildId.toUpperCase(),
      "abcdefab-cdef-4abc-8def-abcdefabcdee",
    ]) {
      await evaluateBuildWithDecisionModel(
        { repositoryId, buildId: id, actorMembershipId: membershipId },
        deps,
      )
    }

    const keys = evaluate.mock.calls.map(([request]) => request.idempotencyKey)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })

  it("saves runtime usage before denying findings after administrator authority is lost", async () => {
    let runtimeReturned = false
    let usageSaved = false
    let usageSavedAtRecheck = false
    const denied = new Error("Repository administrator authority was revoked.")
    const requireRepositoryAdministrator = vi.fn().mockImplementation(() => {
      if (runtimeReturned) {
        usageSavedAtRecheck = usageSaved
        return Promise.reject(denied)
      }
      return Promise.resolve()
    })
    const deps = dependencies({ authorization: { requireRepositoryAdministrator } })
    const usage = [
      {
        connector: "customer-gpu",
        kind: "inference",
        quantity: 2,
        unit: "credits",
        cost: null,
        currency: null,
        source: "customer-runtime",
        metadata: {},
      },
    ]
    vi.spyOn(deps.runtime, "evaluate").mockImplementation(() => {
      runtimeReturned = true
      return Promise.resolve({
        id: "runtime-evaluation-1",
        candidateId: "runtime-candidate-1",
        generation: 8,
        responseDigest: `sha256:${"7".repeat(64)}`,
        evaluations: [
          { learningId: "learning-1", followsProbability: 0.8, breaksProbability: 0.2 },
        ],
        usage,
      })
    })
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    const save = vi.spyOn(deps.store, "saveBuildEvaluation").mockImplementation(async () => {
      await Promise.resolve()
      usageSaved = true
      return { id: "evaluation-record-1" }
    })

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toBe(denied)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ usage }))
    expect(usageSavedAtRecheck).toBe(true)
  })

  it("refuses a Build evaluation when training has reserved all remaining credits", async () => {
    const deps = dependencies()
    vi.spyOn(deps.store, "getMonthlyCommittedCredits").mockResolvedValue("100")
    const prepare = vi.spyOn(deps, "prepareBuildEvaluation")
    const evaluate = vi.spyOn(deps.runtime, "evaluate")
    const save = vi.spyOn(deps.store, "saveBuildEvaluation")

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toMatchObject({ code: "budget_exceeded" })

    expect(prepare).not.toHaveBeenCalled()
    expect(evaluate).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it("authorizes a Build evaluation before taking the repository budget lock", async () => {
    const withControlLock = vi.fn()
    const withRepositoryBudgetLock = vi.fn()
    const deps = dependencies({
      authorization: {
        requireRepositoryAdministrator: vi
          .fn()
          .mockRejectedValue(new Error("A live repository administrator session is required.")),
      },
      withControlLock,
      withRepositoryBudgetLock,
    })

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toThrow("A live repository administrator session is required.")

    expect(withRepositoryBudgetLock).not.toHaveBeenCalled()
    expect(withControlLock).not.toHaveBeenCalled()
  })

  it("does not send Build inference when authority expires while obtaining runtime credentials", async () => {
    let authorityExpired = false
    let dispatchedAuthority: { membershipId: string; repositoryId: string } | undefined
    const denied = new Error("Repository administrator authority was revoked.")
    const requireRepositoryAdministrator = vi
      .fn()
      .mockImplementation(() => (authorityExpired ? Promise.reject(denied) : Promise.resolve()))
    const deps = dependencies({
      authorization: { requireRepositoryAdministrator },
      dispatchAuthorizedRuntimeRequest: async (authority, send) => {
        dispatchedAuthority = authority
        await requireRepositoryAdministrator()
        return send()
      },
    })
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    const send = vi.fn<() => DecisionRuntimeEvaluation>()
    vi.spyOn(deps.runtime, "evaluate").mockImplementation(({ dispatch }) => {
      authorityExpired = true
      if (!dispatch) return Promise.reject(new Error("Expected an authorized dispatch callback."))
      return dispatch(send)
    })
    const save = vi.spyOn(deps.store, "saveBuildEvaluation")

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toBe(denied)
    expect(dispatchedAuthority).toEqual({ membershipId, repositoryId })
    expect(send).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it("rechecks the promoted candidate's learnings after authorized dispatch locks, before the final authority check", async () => {
    const events: string[] = []
    const ineligible = new Error("The eligible learnings changed during Build evaluation.")
    const lockLost = new Error("The publication lock connection ended.")
    let eligible = true
    let publication = new AbortController()
    let loseLockDuringAuthority = false
    const deps = dependencies({
      dispatchAuthorizedRuntimeRequest: async (_authority, send, guard) => {
        events.push("authority locked")
        await guard?.verify?.()
        if (loseLockDuringAuthority) publication.abort(lockLost)
        events.push("authority rechecked")
        return send()
      },
    })
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    const getCandidate = vi
      .spyOn(deps.store, "getCandidate")
      .mockResolvedValue({ consentGrantId: "grant-of-candidate-1" } as never)
    const prepare = vi.spyOn(deps, "prepareBuildEvaluation").mockResolvedValue({
      state: {},
      images: [],
      questions: {},
      route: "/",
      views: [],
      questionDigest,
      screenshotSetDigest: buildSetDigest,
      withCurrentQuestions: (send) =>
        send(
          () => {
            events.push("learnings verified")
            return eligible ? Promise.resolve() : Promise.reject(ineligible)
          },
          () => publication.signal.throwIfAborted(),
        ),
    })
    const send = vi.fn<() => DecisionRuntimeEvaluation>(() => {
      events.push("sent")
      throw new Error("Stop after the send starts.")
    })
    vi.spyOn(deps.runtime, "evaluate").mockImplementation(({ dispatch }) => dispatch!(send))
    function evaluate() {
      return evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      )
    }

    await expect(evaluate()).rejects.toThrow("Stop after the send starts.")
    expect(getCandidate).toHaveBeenCalledWith(repositoryId, "candidate-1")
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ consentGrantId: "grant-of-candidate-1" }),
    )
    expect(events).toEqual([
      "authority locked",
      "learnings verified",
      "authority rechecked",
      "sent",
    ])

    eligible = false
    await expect(evaluate()).rejects.toBe(ineligible)
    expect(send).toHaveBeenCalledOnce()

    eligible = true
    publication = new AbortController()
    loseLockDuringAuthority = true
    await expect(evaluate()).rejects.toBe(lockLost)
    expect(send).toHaveBeenCalledOnce()

    getCandidate.mockResolvedValue({} as never)
    await expect(evaluate()).rejects.toMatchObject({ status: 409, code: "learning_ineligible" })
    expect(prepare).toHaveBeenCalledTimes(3)
  })

  it("does not prepare or dispatch a Build evaluation without the repository budget lock", async () => {
    const withControlLock = vi.fn()
    const withRepositoryBudgetLock = vi.fn().mockRejectedValue(new Error("budget lock busy"))
    const deps = dependencies({ withControlLock, withRepositoryBudgetLock })
    const prepare = vi.spyOn(deps, "prepareBuildEvaluation")
    const evaluate = vi.spyOn(deps.runtime, "evaluate")

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toThrow("budget lock busy")

    expect(withRepositoryBudgetLock).toHaveBeenCalledWith(repositoryId, expect.any(Function))
    expect(withControlLock).not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
    expect(evaluate).not.toHaveBeenCalled()
  })

  it("does not dispatch a Build evaluation when settings change during preparation", async () => {
    const deps = dependencies()
    const settings = {
      enabled: true,
      backend: "customer-gpu",
      maxUpdates: 500,
      maxSeconds: 1_800,
      monthlyBudgetCredits: "100",
    }
    vi.spyOn(deps.store, "getConfiguration")
      .mockResolvedValueOnce({ ...settings, generation: 3 })
      .mockResolvedValueOnce({ ...settings, generation: 4 })
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    const prepare = vi.spyOn(deps, "prepareBuildEvaluation")
    const evaluate = vi.spyOn(deps.runtime, "evaluate")

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toMatchObject({ code: "configuration_stale" })

    expect(prepare).toHaveBeenCalledOnce()
    expect(evaluate).not.toHaveBeenCalled()
  })

  it("does not dispatch a Build evaluation when the budget is used during preparation", async () => {
    const deps = dependencies()
    vi.spyOn(deps.store, "getMonthlyCommittedCredits")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("100")
    vi.spyOn(deps.store, "getPromotion").mockResolvedValue({
      candidateId: "candidate-1",
      runtimeCandidateId: "runtime-candidate-1",
      previousCandidateId: null,
      previousRuntimeCandidateId: null,
      runtimeGeneration: 8,
    })
    const prepare = vi.spyOn(deps, "prepareBuildEvaluation")
    const evaluate = vi.spyOn(deps.runtime, "evaluate")

    await expect(
      evaluateBuildWithDecisionModel(
        { repositoryId, buildId, actorMembershipId: membershipId },
        deps,
      ),
    ).rejects.toMatchObject({ code: "budget_exceeded" })

    expect(prepare).toHaveBeenCalledOnce()
    expect(evaluate).not.toHaveBeenCalled()
  })
  it("records usage when the runtime returns despite an aborted lock signal", async () => {
    const controller = new AbortController()
    const base = dependencies({
      withRepositoryBudgetLock: (_repositoryId, operation) => operation(controller.signal),
    })
    const saveBuildEvaluation = vi.fn().mockResolvedValue({ id: "evaluation-record-1" })
    const usage = [
      {
        connector: "customer-gpu",
        kind: "inference",
        quantity: 2,
        unit: "credits",
        cost: null,
        currency: null,
        source: "customer-runtime",
        metadata: {},
      },
    ]
    const deps = {
      ...base,
      runtime: {
        ...base.runtime,
        evaluate: vi.fn().mockImplementation(() => {
          controller.abort()
          return Promise.resolve({
            id: "runtime-evaluation-1",
            candidateId: "runtime-candidate-1",
            generation: 8,
            responseDigest: `sha256:${"7".repeat(64)}`,
            evaluations: [],
            usage,
          })
        }),
      },
      store: {
        ...base.store,
        saveBuildEvaluation,
        getPromotion: vi.fn().mockResolvedValue({
          candidateId: "candidate-1",
          runtimeCandidateId: "runtime-candidate-1",
          previousCandidateId: null,
          previousRuntimeCandidateId: null,
          runtimeGeneration: 8,
        }),
      },
    }

    await evaluateBuildWithDecisionModel(
      { repositoryId, buildId, actorMembershipId: membershipId },
      deps,
    )

    expect(saveBuildEvaluation).toHaveBeenCalledWith(expect.objectContaining({ usage }))
  })
})
