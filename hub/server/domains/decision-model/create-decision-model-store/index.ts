import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"

import { saveDecisionBuildEvaluation } from "../../../repositories/decision-build-evaluations/save-decision-build-evaluation/index.ts"
import { sumDecisionBuildEvaluationCredits } from "../../../repositories/decision-build-evaluations/sum-decision-build-evaluation-credits/index.ts"
import { getDecisionCandidate } from "../../../repositories/decision-candidates/get-decision-candidate/index.ts"
import { saveDecisionCandidate } from "../../../repositories/decision-candidates/save-decision-candidate/index.ts"
import { rejectDecisionCandidate } from "../../../repositories/decision-candidates/reject-decision-candidate/index.ts"
import { getDecisionModelConfiguration } from "../../../repositories/decision-model-configurations/get-decision-model-configuration/index.ts"
import { lockDecisionModelConfiguration } from "../../../repositories/decision-model-configurations/lock-decision-model-configuration/index.ts"
import { tryLockDecisionModelBudget } from "../../../repositories/decision-model-configurations/try-lock-decision-model-budget/index.ts"
import { getDecisionModelPromotion } from "../../../repositories/decision-model-promotions/get-decision-model-promotion/index.ts"
import { saveDecisionModelPromotion } from "../../../repositories/decision-model-promotions/save-decision-model-promotion/index.ts"
import { createOrGetDecisionTrainingJob } from "../../../repositories/decision-training-jobs/create-or-get-decision-training-job/index.ts"
import { getDecisionTrainingJob } from "../../../repositories/decision-training-jobs/get-decision-training-job/index.ts"
import { sumDecisionTrainingUsage } from "../../../repositories/decision-training-jobs/sum-decision-training-usage/index.ts"
import { updateDecisionTrainingJob } from "../../../repositories/decision-training-jobs/update-decision-training-job/index.ts"
import { requestDecisionTrainingCancellation } from "../../../repositories/decision-training-jobs/request-decision-training-cancellation/index.ts"
import { markDecisionTrainingSubmitting } from "../../../repositories/decision-training-jobs/mark-decision-training-submitting/index.ts"
import { createSecurityAudit } from "../../../repositories/security-audits/create-security-audit/index.ts"
import { lockRepositoryAdministratorAuthority } from "../../../repositories/repository-access/lock-repository-administrator-authority/index.ts"
import { DecisionModelError } from "../errors.ts"
import type { DecisionModelStore, DecisionTrainingJobRecord } from "../types.ts"

const activeStates = ["QUEUED", "SUBMITTING", "CANCEL_REQUESTED", "SUBMITTED", "RUNNING"] as const

function decimalUnits(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".")
  return BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(9, "0"))
}

function decimalString(value: bigint): string {
  const whole = value / 1_000_000_000n
  const fraction = (value % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "")
  return fraction ? `${whole}.${fraction}` : whole.toString()
}

function jobRecord(
  job: Awaited<ReturnType<typeof getDecisionTrainingJob>> extends infer Result
    ? NonNullable<Result>
    : never,
): DecisionTrainingJobRecord {
  return {
    id: job.id,
    repositoryId: job.repositoryId,
    requestedByMembershipId: job.requestedByMembershipId,
    idempotencyKey: job.idempotencyKey,
    runtimeJobId: job.runtimeJobId,
    runtimeTasksetId: job.runtimeTasksetId,
    configurationGeneration: job.configurationGeneration,
    state: job.state,
    backend: job.backend,
    maxUpdates: job.maxUpdates,
    maxSeconds: job.maxSeconds,
    budgetCredits: job.budgetCredits.toString(),
    consentGrantId: job.consentGrantId,
    trainingExportId: job.trainingExportId,
    evidenceDigest: job.evidenceDigest,
    exportDigest: job.exportDigest,
    repeatableReviewSnapshotDigest: job.repeatableReviewSnapshotDigest,
    questionDigest: job.questionDigest,
    buildSetDigest: job.buildSetDigest,
    tasksetDigest: job.tasksetDigest,
    candidateRuntimeId: job.candidateRuntimeId,
    failureCode: job.failureCode,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  }
}

export function createDecisionModelStore(
  database: PrismaClient,
  options: {
    authorizeRepositoryAdministration?: (
      transaction: Prisma.TransactionClient,
      input: { membershipId: string; repositoryId: string },
    ) => Promise<boolean>
  } = {},
): DecisionModelStore {
  const authorize =
    options.authorizeRepositoryAdministration ?? lockRepositoryAdministratorAuthority
  async function requireAuthority(
    transaction: Prisma.TransactionClient,
    authority: { membershipId: string; repositoryId: string },
  ) {
    if (!(await authorize(transaction, authority))) {
      throw new DecisionModelError(
        403,
        "access_denied",
        "Repository administrator access is required.",
      )
    }
  }
  async function monthlyCommittedCredits(
    transaction: Pick<Prisma.TransactionClient, "decisionTrainingJob" | "$queryRaw">,
    repositoryId: string,
    since: Date,
  ) {
    const [groups, evaluationCredits] = await Promise.all([
      transaction.decisionTrainingJob.groupBy({
        by: ["state", "usageUnit"],
        // Jobs from earlier months count while active and in the month they finish.
        where: {
          repositoryId,
          OR: [
            { createdAt: { gte: since } },
            { finishedAt: { gte: since } },
            { state: { in: [...activeStates] } },
          ],
        },
        _sum: { budgetCredits: true, usageQuantity: true },
      }),
      sumDecisionBuildEvaluationCredits(transaction, repositoryId, since),
    ])
    let committed = new Prisma.Decimal(evaluationCredits)
    for (const group of groups) {
      if (activeStates.some((state) => state === group.state) || group.usageUnit === null) {
        committed = committed.plus(group._sum.budgetCredits ?? 0)
      } else if (group.usageUnit === "credits") {
        committed = committed.plus(group._sum.usageQuantity ?? 0)
      }
    }
    return committed.toString()
  }
  // Runtime-copy discovery precedes the deletion request, and its receipt sets the
  // runtime deletion ID. Until then, a withdrawn grant's copies may be unlinked, so
  // candidate use stays blocked for the whole repository.
  async function hasUndiscoveredDeletion(
    client: Prisma.TransactionClient,
    repositoryId: string,
  ): Promise<boolean> {
    const deletion = await client.decisionRuntimeDeletion.findFirst({
      where: { repositoryId, state: "PENDING", runtimeDeletionId: null },
      select: { id: true },
    })
    return Boolean(deletion)
  }
  async function revokedByRuntimeGrant(
    client: Prisma.TransactionClient,
    repositoryId: string,
    tasksetDigest: string,
  ): Promise<boolean> {
    const [deletions, copies] = await Promise.all([
      client.decisionRuntimeDeletion.findMany({
        where: {
          repositoryId,
          state: { in: ["PENDING", "COMPLETED", "FAILED"] },
          grantId: { not: null },
        },
        select: { grantId: true },
      }),
      client.decisionRuntimeCopy.findMany({
        where: { repositoryId },
        select: { grantIds: true, tasksetDigest: true },
      }),
    ])
    const withdrawn = new Set(deletions.flatMap(({ grantId }) => (grantId ? [grantId] : [])))
    return copies.some(
      ({ grantIds, tasksetDigest: copyTasksetDigest }) =>
        Array.isArray(grantIds) &&
        grantIds.some((grantId) => typeof grantId === "string" && withdrawn.has(grantId)) &&
        (copyTasksetDigest === null || copyTasksetDigest === tasksetDigest),
    )
  }

  return {
    async getConfiguration(repositoryId) {
      const configuration = await getDecisionModelConfiguration(database, repositoryId)
      return configuration
        ? {
            enabled: configuration.enabled,
            generation: configuration.generation,
            backend: configuration.backend,
            maxUpdates: configuration.maxUpdates,
            maxSeconds: configuration.maxSeconds,
            monthlyBudgetCredits: configuration.monthlyBudgetCredits.toString(),
          }
        : null
    },
    async getMonthlyUsageCredits(repositoryId, since) {
      const [training, evaluation] = await Promise.all([
        sumDecisionTrainingUsage(database, repositoryId, since),
        sumDecisionBuildEvaluationCredits(database, repositoryId, since),
      ])
      return new Prisma.Decimal(training).plus(evaluation).toString()
    },
    getMonthlyCommittedCredits: (repositoryId, since) =>
      monthlyCommittedCredits(database, repositoryId, since),
    async createOrGetJob(input) {
      return database.$transaction(
        async (transaction) => {
          // Lock order is session authority, repository budget, then configuration row.
          if (
            !(await authorize(transaction, {
              membershipId: input.requestedByMembershipId,
              repositoryId: input.repositoryId,
            }))
          ) {
            throw new DecisionModelError(
              403,
              "access_denied",
              "Repository administrator access is required.",
            )
          }
          if (!(await tryLockDecisionModelBudget(transaction, input.repositoryId))) {
            throw new DecisionModelError(
              409,
              "control_busy",
              "Another decision-model budget operation is still running for this repository.",
            )
          }
          await transaction.$queryRaw`
            SELECT id
            FROM decision_model_configurations
            WHERE repository_id = ${input.repositoryId}::uuid
            FOR UPDATE
          `
          // A concurrent training reservation can hold this row, so authority is read again after the wait.
          if (
            !(await authorize(transaction, {
              membershipId: input.requestedByMembershipId,
              repositoryId: input.repositoryId,
            }))
          ) {
            throw new DecisionModelError(
              403,
              "access_denied",
              "Repository administrator access is required.",
            )
          }
          const configuration = await getDecisionModelConfiguration(transaction, input.repositoryId)
          if (
            !configuration?.enabled ||
            configuration.generation !== input.configurationGeneration
          ) {
            throw new DecisionModelError(
              409,
              "configuration_stale",
              "The repository decision-model settings changed.",
            )
          }
          const existing = await getDecisionTrainingJobByIdempotencyKey(
            transaction,
            input.repositoryId,
            input.idempotencyKey,
          )
          if (existing) return { created: false, job: jobRecord(existing) }
          const since = new Date()
          since.setUTCDate(1)
          since.setUTCHours(0, 0, 0, 0)
          const committed = await monthlyCommittedCredits(transaction, input.repositoryId, since)
          const remaining =
            decimalUnits(configuration.monthlyBudgetCredits.toFixed(9)) -
            decimalUnits(new Prisma.Decimal(committed).toFixed(9))
          if (remaining < 1_000_000_000n) {
            throw new DecisionModelError(
              409,
              "budget_exceeded",
              "The repository decision-model budget has been reached.",
            )
          }
          const result = await createOrGetDecisionTrainingJob(transaction, {
            repositoryId: input.repositoryId,
            requestedByMembershipId: input.requestedByMembershipId,
            idempotencyKey: input.idempotencyKey,
            configurationGeneration: input.configurationGeneration,
            backend: input.settings.backend,
            maxUpdates: input.settings.maxUpdates,
            maxSeconds: input.settings.maxSeconds,
            budgetCredits: decimalString(remaining),
            consentGrantId: input.taskset.consentGrantId,
            trainingExportId: input.taskset.trainingExportId,
            evidenceDigest: input.taskset.evidenceDigest,
            exportDigest: input.taskset.exportDigest,
            repeatableReviewSnapshotDigest: input.taskset.repeatableReviewSnapshotDigest,
            questionDigest: input.taskset.questionDigest,
            buildSetDigest: input.taskset.buildSetDigest,
            tasksetDigest: input.taskset.tasksetDigest,
          })
          if (result.created) {
            await createSecurityAudit(transaction, {
              id: randomUUID(),
              type: "decision_training",
              actorMembershipId: input.requestedByMembershipId,
              outcome: "requested",
              repositoryId: input.repositoryId,
              jobId: result.job.id,
            })
          }
          return { created: result.created, job: jobRecord(result.job) }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      )
    },
    async getJob(repositoryId, jobId) {
      const job = await getDecisionTrainingJob(database, repositoryId, jobId)
      return job ? jobRecord(job) : null
    },
    async getJobByIdempotencyKey(repositoryId, idempotencyKey) {
      const job = await getDecisionTrainingJobByIdempotencyKey(
        database,
        repositoryId,
        idempotencyKey,
      )
      return job ? jobRecord(job) : null
    },
    async markJobSubmitted(input) {
      const result = await updateDecisionTrainingJob(database, {
        id: input.jobId,
        runtimeJobId: input.runtimeJobId,
        runtimeTasksetId: input.runtimeTasksetId,
        expectedStates: ["QUEUED"],
      })
      return jobRecord(result.job)
    },
    async markJobSubmitting(jobId) {
      return jobRecord(await markDecisionTrainingSubmitting(database, jobId))
    },
    async requestCancellation(input) {
      return database.$transaction(async (transaction) => {
        if (
          !(await authorize(transaction, {
            membershipId: input.actorMembershipId,
            repositoryId: input.repositoryId,
          }))
        ) {
          throw new DecisionModelError(
            403,
            "access_denied",
            "Repository administrator access is required.",
          )
        }
        const result = await requestDecisionTrainingCancellation(transaction, input.jobId)
        // The job update can wait on another row lock, so the session can expire meanwhile.
        await requireAuthority(transaction, {
          membershipId: input.actorMembershipId,
          repositoryId: input.repositoryId,
        })
        if (result.terminal) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_training",
            actorMembershipId: input.actorMembershipId,
            outcome: "cancelled",
            repositoryId: input.repositoryId,
            jobId: input.jobId,
          })
        }
        return { terminal: result.terminal, job: jobRecord(result.job) }
      })
    },
    async completeAdministratorCancellation(input) {
      return database.$transaction(async (transaction) => {
        if (
          !(await authorize(transaction, {
            membershipId: input.actorMembershipId,
            repositoryId: input.repositoryId,
          }))
        ) {
          throw new DecisionModelError(
            403,
            "access_denied",
            "Repository administrator access is required.",
          )
        }
        const result = await updateDecisionTrainingJob(transaction, {
          id: input.jobId,
          state: input.state,
          expectedStates: [...activeStates],
          failureCode: input.failureCode,
          usage: input.usage,
        })
        // The job update can wait on another row lock, so the session can expire meanwhile.
        await requireAuthority(transaction, {
          membershipId: input.actorMembershipId,
          repositoryId: input.repositoryId,
        })
        if (result.changed) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_training",
            actorMembershipId: input.actorMembershipId,
            outcome: input.state === "FAILED" ? "failed" : "cancelled",
            repositoryId: input.repositoryId,
            jobId: input.jobId,
            ...(input.failureCode ? { reason: input.failureCode } : {}),
          })
        }
        return jobRecord(result.job)
      })
    },
    async updateJobState(input) {
      return database.$transaction(async (transaction) => {
        const result = await updateDecisionTrainingJob(transaction, {
          id: input.jobId,
          state: input.state,
          expectedStates: input.expectedStates ?? [...activeStates],
          candidateRuntimeId: input.candidateRuntimeId,
          failureCode: input.failureCode,
          usage: input.usage,
          zeroUsage: input.zeroUsage,
        })
        if (result.changed && input.audit) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_training",
            actorMembershipId: input.audit.actorMembershipId,
            outcome: input.audit.outcome,
            repositoryId: input.audit.repositoryId,
            jobId: input.jobId,
            ...(input.audit.reason ? { reason: input.audit.reason } : {}),
          })
        }
        return jobRecord(result.job)
      })
    },
    async completeJobWithCandidate(input) {
      return database.$transaction(async (transaction) => {
        const result = await updateDecisionTrainingJob(transaction, {
          id: input.trainingJobId,
          state: "SUCCEEDED",
          expectedStates: ["SUBMITTED", "RUNNING"],
          candidateRuntimeId: input.runtimeCandidateId,
          usage: input.jobUsage,
        })
        if (!result.changed) return { candidate: null, job: jobRecord(result.job) }
        const candidate = await saveDecisionCandidate(transaction, {
          ...input,
          learningMetrics: input.learningMetrics,
        })
        if (input.actorMembershipId) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_training",
            actorMembershipId: input.actorMembershipId,
            outcome: "succeeded",
            repositoryId: input.repositoryId,
            jobId: input.trainingJobId,
          })
        }
        return {
          candidate: {
            id: candidate.id,
            repositoryId: candidate.repositoryId,
            runtimeCandidateId: candidate.runtimeCandidateId,
            tasksetDigest: candidate.tasksetDigest,
            rejectedAt: candidate.rejectedAt,
            productionEligible: candidate.productionEligible,
            consentGrantId: result.job.consentGrantId,
            questionDigest: result.job.questionDigest,
          },
          job: jobRecord(result.job),
        }
      })
    },
    async getCandidate(repositoryId, candidateId) {
      const candidate = await getDecisionCandidate(database, repositoryId, candidateId)
      return candidate
        ? {
            id: candidate.id,
            repositoryId: candidate.repositoryId,
            runtimeCandidateId: candidate.runtimeCandidateId,
            tasksetDigest: candidate.tasksetDigest,
            rejectedAt: candidate.rejectedAt,
            productionEligible: candidate.productionEligible,
            consentGrantId: candidate.trainingJob.consentGrantId,
            questionDigest: candidate.trainingJob.questionDigest,
          }
        : null
    },
    async rejectCandidate(input) {
      return database.$transaction(async (transaction) => {
        if (
          !(await authorize(transaction, {
            membershipId: input.rejectedByMembershipId,
            repositoryId: input.repositoryId,
          }))
        ) {
          throw new DecisionModelError(
            403,
            "access_denied",
            "Repository administrator access is required.",
          )
        }
        await transaction.$queryRaw`
          SELECT id
          FROM decision_candidates
          WHERE id = ${input.candidateId}::uuid
            AND repository_id = ${input.repositoryId}::uuid
          FOR UPDATE
        `
        // The candidate row lock can outlast the session.
        await requireAuthority(transaction, {
          membershipId: input.rejectedByMembershipId,
          repositoryId: input.repositoryId,
        })
        const result = await rejectDecisionCandidate(transaction, {
          ...input,
          rejectedAt: new Date(),
        })
        if (result.status === "promoted") {
          throw new DecisionModelError(
            409,
            "candidate_already_promoted",
            "A promoted decision candidate cannot be rejected.",
          )
        }
        if (result.status === "not-found") {
          throw new DecisionModelError(404, "candidate_not_found", "Decision candidate not found.")
        }
        if (result.status === "rejected") {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_candidate_rejection",
            actorMembershipId: input.rejectedByMembershipId,
            repositoryId: input.repositoryId,
            candidateId: input.candidateId,
          })
        }
        return {
          id: result.candidate.id,
          repositoryId: result.candidate.repositoryId,
          runtimeCandidateId: result.candidate.runtimeCandidateId,
          tasksetDigest: result.candidate.tasksetDigest,
          rejectedAt: result.candidate.rejectedAt,
        }
      })
    },
    async getPromotion(repositoryId) {
      const promotion = await getDecisionModelPromotion(database, repositoryId)
      return promotion
        ? {
            candidateId: promotion.candidateId,
            runtimeCandidateId: promotion.candidate.runtimeCandidateId,
            previousCandidateId: promotion.previousCandidateId,
            previousRuntimeCandidateId: promotion.previousCandidate?.runtimeCandidateId ?? null,
            runtimeGeneration: Number(promotion.runtimeGeneration),
          }
        : null
    },
    async savePromotion({ requireLiveAuthority, ...input }) {
      // Reconcile a promotion this request dispatched even if its requesting session ended.
      return database.$transaction(async (transaction) => {
        await transaction.$queryRaw`
          SELECT id
          FROM decision_candidates
          WHERE id = ${input.candidateId}::uuid
            AND repository_id = ${input.repositoryId}::uuid
          FOR UPDATE
        `
        const candidate = await transaction.decisionCandidate.findFirst({
          where: { id: input.candidateId, repositoryId: input.repositoryId },
          select: { rejectedAt: true },
        })
        if (!candidate) {
          throw new DecisionModelError(404, "candidate_not_found", "Decision candidate not found.")
        }
        if (candidate.rejectedAt) {
          throw new DecisionModelError(
            409,
            "candidate_rejected",
            "A rejected decision candidate cannot be promoted.",
          )
        }
        if (requireLiveAuthority) {
          await requireAuthority(transaction, {
            membershipId: input.promotedByMembershipId,
            repositoryId: input.repositoryId,
          })
        }
        const promotion = await saveDecisionModelPromotion(transaction, {
          ...input,
          runtimeGeneration: BigInt(input.runtimeGeneration),
        })
        await createSecurityAudit(transaction, {
          id: randomUUID(),
          type: "decision_promotion",
          actorMembershipId: input.promotedByMembershipId,
          operation: input.operation === "PROMOTE" ? "promote" : "rollback",
          outcome: "succeeded",
          repositoryId: input.repositoryId,
          candidateId: input.candidateId,
          generation: input.runtimeGeneration,
        })
        return {
          candidateId: promotion.candidateId,
          runtimeCandidateId: promotion.candidate.runtimeCandidateId,
          previousCandidateId: promotion.previousCandidateId,
          previousRuntimeCandidateId: promotion.previousCandidate?.runtimeCandidateId ?? null,
          runtimeGeneration: Number(promotion.runtimeGeneration),
        }
      })
    },
    async saveBuildEvaluation(input) {
      // Evaluation authorizes before runtime dispatch. Saving reconciles the result and
      // its usage, so it must not depend on the requesting session still being live.
      return database.$transaction(async (transaction) => {
        const summary: Prisma.InputJsonObject = {
          findings: input.summary.findings.map((finding) => ({
            learning: {
              id: finding.learning.id,
            },
            route: finding.route,
            views: finding.views.map((view) => ({
              viewport: view.viewport,
              theme: view.theme,
            })),
            followsProbability: finding.followsProbability,
            breaksProbability: finding.breaksProbability,
            explanation: finding.explanation,
          })),
        }
        return saveDecisionBuildEvaluation(transaction, {
          ...input,
          promotionGeneration: BigInt(input.promotionGeneration),
          summary,
        })
      })
    },
    async isTasksetRevoked(input) {
      const direct = await database.decisionRuntimeDeletion.findFirst({
        where: {
          repositoryId: input.repositoryId,
          state: { in: ["PENDING", "COMPLETED", "FAILED"] },
          OR: [
            { exportId: input.exportId },
            { grantId: input.grantId },
            { evidenceDigest: input.evidenceDigest },
            { tasksetDigest: input.tasksetDigest },
          ],
        },
        select: { id: true },
      })
      return (
        Boolean(direct) || revokedByRuntimeGrant(database, input.repositoryId, input.tasksetDigest)
      )
    },
    async isCandidateRevoked(repositoryId, candidateId, transaction) {
      const client = transaction ?? database
      const candidate = await client.decisionCandidate.findFirst({
        where: { id: candidateId, repositoryId },
        select: {
          trainingJob: {
            select: {
              trainingExportId: true,
              consentGrantId: true,
              evidenceDigest: true,
              tasksetDigest: true,
            },
          },
        },
      })
      if (!candidate) return false
      const direct = await client.decisionRuntimeDeletion.findFirst({
        where: {
          repositoryId,
          state: { in: ["PENDING", "COMPLETED", "FAILED"] },
          OR: [
            { exportId: candidate.trainingJob.trainingExportId },
            { grantId: candidate.trainingJob.consentGrantId },
            { evidenceDigest: candidate.trainingJob.evidenceDigest },
            { tasksetDigest: candidate.trainingJob.tasksetDigest },
          ],
        },
        select: { id: true },
      })
      return (
        Boolean(direct) ||
        (await hasUndiscoveredDeletion(client, repositoryId)) ||
        revokedByRuntimeGrant(client, repositoryId, candidate.trainingJob.tasksetDigest)
      )
    },
    async createOrGetDeletion(input) {
      const selectors = input.selectors
      const record = await database.$transaction(async (transaction) => {
        // Browser stores bind this authorizer to a live session; reconciliation uses recorded consent.
        async function requireRequesterAuthority() {
          if (!options.authorizeRepositoryAdministration) return
          if (!input.requestedByMembershipId) {
            throw new DecisionModelError(
              403,
              "access_denied",
              "Repository administrator access is required.",
            )
          }
          await requireAuthority(transaction, {
            membershipId: input.requestedByMembershipId,
            repositoryId: input.repositoryId,
          })
        }
        await requireRequesterAuthority()
        // Authorized dispatch rechecks revocation under the share lock, so an unsent
        // evaluation either sees this record or sends before it commits.
        await lockDecisionModelConfiguration(transaction, input.repositoryId, "update")
        // The configuration lock can outlast the session.
        await requireRequesterAuthority()
        // The record blocks new evaluations at once. A Build evaluation holds this lock
        // through dispatch, so runtime cleanup waits until the in-flight evaluation ends.
        const cleanupDeferred = !(await tryLockDecisionModelBudget(transaction, input.repositoryId))
        const deletion = await transaction.decisionRuntimeDeletion.upsert({
          where: {
            repositoryId_idempotencyKey: {
              repositoryId: input.repositoryId,
              idempotencyKey: input.idempotencyKey,
            },
          },
          create: {
            repositoryId: input.repositoryId,
            requestedByMembershipId: input.requestedByMembershipId,
            idempotencyKey: input.idempotencyKey,
            exportId: selectors.exportId,
            grantId: selectors.grantId,
            evidenceDigest: selectors.evidenceDigest,
            tasksetDigest: selectors.tasksetDigest,
            reason: input.reason,
          },
          update: {},
        })
        return { deletion, cleanupDeferred }
      })
      return {
        id: record.deletion.id,
        runtimeDeletionId: record.deletion.runtimeDeletionId,
        state: record.deletion.state,
        cleanupDeferred: record.cleanupDeferred,
      }
    },
    async saveRuntimeCopies(repositoryId, copies) {
      await database.$transaction(
        copies.map((copy) =>
          database.decisionRuntimeCopy.upsert({
            where: {
              repositoryId_runtimeCopyId: {
                repositoryId,
                runtimeCopyId: copy.runtimeCopyId,
              },
            },
            create: {
              repositoryId,
              runtimeCopyId: copy.runtimeCopyId,
              kind: copy.kind,
              runtimeConnector: copy.storage.connector,
              runtimeReference: copy.storage.reference,
              exportId: copy.sourceTrainingExportId,
              grantIds: copy.permittingGrantIds ?? [],
              evidenceDigest: copy.evidenceDigest,
              tasksetDigest: copy.tasksetDigest,
              useState: copy.useState,
              promotionState: copy.promotionState,
              retention: copy.retention as Prisma.InputJsonValue,
              runtimeCreatedAt: copy.createdAt ? new Date(copy.createdAt) : null,
              disclosedAt: new Date(),
            },
            update: {
              useState: copy.useState,
              promotionState: copy.promotionState,
              runtimeConnector: copy.storage.connector,
              runtimeReference: copy.storage.reference,
              exportId: copy.sourceTrainingExportId,
              grantIds: copy.permittingGrantIds ?? [],
              evidenceDigest: copy.evidenceDigest,
              tasksetDigest: copy.tasksetDigest,
              retention: copy.retention as Prisma.InputJsonValue,
              runtimeCreatedAt: copy.createdAt ? new Date(copy.createdAt) : null,
              disclosedAt: new Date(),
            },
          }),
        ),
      )
    },
    async updateDeletionReceipt(deletionId, receipt) {
      await database.$transaction(async (transaction) => {
        const existing = await transaction.decisionRuntimeDeletion.findUniqueOrThrow({
          where: { id: deletionId },
        })
        const state =
          receipt.state === "completed"
            ? "COMPLETED"
            : receipt.failures.length > 0 && receipt.pendingItems.length === 0
              ? "FAILED"
              : "PENDING"
        const receiptJson: Prisma.InputJsonObject = {
          id: receipt.id,
          state: receipt.state,
          selectors: { ...receipt.selectors },
          items: receipt.items.map((item) => ({
            kind: item.kind,
            runtimeCopyId: item.runtimeCopyId,
            state: item.state,
            ...(item.storage
              ? {
                  storage: {
                    connector: item.storage.connector,
                    reference: item.storage.reference,
                  },
                }
              : {}),
            ...(item.retention ? { retention: item.retention as Prisma.InputJsonObject } : {}),
          })),
          pendingItems: receipt.pendingItems.map((item) => ({ ...item })),
          failures: receipt.failures.map((item) => ({ ...item })),
          updatedAt: receipt.updatedAt,
          ...(receipt.revokedAt ? { revokedAt: receipt.revokedAt } : {}),
          ...(receipt.completedAt ? { completedAt: receipt.completedAt } : {}),
        }
        await transaction.decisionRuntimeDeletion.update({
          where: { id: deletionId },
          data: {
            runtimeDeletionId: receipt.id,
            state,
            pendingCount: receipt.pendingItems.length,
            failureCount: receipt.failures.length,
            receipt: receiptJson,
            failureCode: receipt.failures[0]?.code,
            revokedAt: receipt.revokedAt ? new Date(receipt.revokedAt) : undefined,
            completedAt: receipt.completedAt ? new Date(receipt.completedAt) : undefined,
          },
        })
        if (existing.state !== state && state !== "PENDING") {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "decision_runtime_deletion",
            actorMembershipId: existing.requestedByMembershipId,
            repositoryId: existing.repositoryId,
            deletionId,
            outcome: state === "COMPLETED" ? "completed" : "failed",
          })
        }
      })
    },
    async getDeletion(id) {
      return database.decisionRuntimeDeletion.findUnique({
        where: { id },
        select: {
          id: true,
          repositoryId: true,
          runtimeDeletionId: true,
          state: true,
        },
      })
    },
    listPendingDeletions: () =>
      database.decisionRuntimeDeletion.findMany({
        where: { state: "PENDING" },
        select: { id: true, repositoryId: true, runtimeDeletionId: true },
        orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
        take: 100,
      }),
  }
}

function getDecisionTrainingJobByIdempotencyKey(
  database: Pick<Prisma.TransactionClient, "decisionTrainingJob">,
  repositoryId: string,
  idempotencyKey: string,
) {
  return database.decisionTrainingJob.findUnique({
    where: { repositoryId_idempotencyKey: { repositoryId, idempotencyKey } },
  })
}
