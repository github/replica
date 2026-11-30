import { randomUUID } from "node:crypto"
import { lstat } from "node:fs/promises"
import { resolve } from "node:path"
import type { Logger } from "pino"

import type { Prisma } from "../../../../generated/prisma/client.ts"
import { getCopilotConnectionStatus } from "../../../../domains/copilot-connection/get-copilot-connection-status/index.ts"
import { ReviewCommentError } from "../../../../domains/review-comments/errors.ts"
import { executeLearningDecision } from "../../../../domains/learning/execute-learning-decision/index.ts"
import { changePickAndPolishConsent } from "../../../../domains/learning/change-pick-and-polish-consent/index.ts"
import { createReviewCommentLearningSource } from "../../../../domains/learning/create-review-comment-learning-source/index.ts"
import { getLearningHistory } from "../../../../domains/learning/get-learning-history/index.ts"
import { getLearningOverview } from "../../../../domains/learning/get-learning-overview/index.ts"
import { getLearningRepositoryScope } from "../../../../domains/learning/get-learning-repository-scope/index.ts"
import { findSoloLearningStore } from "../../../../domains/learning/find-solo-learning-store/index.ts"
import { listLocalLearningActivity } from "../../../../domains/learning/list-local-learning-activity/index.ts"
import { learningRunJob } from "../../../../domains/learning/jobs/learning-run.ts"
import { redactReviewCommentJob } from "../../../../domains/learning/jobs/redact-review-comment.ts"
import type { ReviewCommentLearningSource } from "../../../../domains/learning/review-comment-learning-source/types.ts"
import { readLearningConfiguration } from "../../../../domains/learning/read-learning-configuration/index.ts"
import { createJobQueue } from "../../../../integrations/bullmq/create-job-queue/index.ts"
import { enqueueJob } from "../../../../integrations/bullmq/enqueue-job/index.ts"
import { LearningCommandError } from "../../../../integrations/learning/run-learning-command/errors.ts"
import { withLearningExecutionLock } from "../../../../integrations/postgres/with-learning-execution-lock/index.ts"
import { prisma } from "../../../../integrations/prisma/index.ts"
import { classifyPrismaTransactionError } from "../../../../integrations/prisma/classify-transaction-error/index.ts"
import { getCopilotConnectionState } from "../../../../repositories/copilot-connection-states/get-copilot-connection-state/index.ts"
import { getCopilotConnection } from "../../../../repositories/copilot-connections/get-copilot-connection/index.ts"
import { getRepositoryLearningSetting } from "../../../../repositories/learning-settings/get-repository-learning-setting/index.ts"
import { saveRepositoryLearningSetting } from "../../../../repositories/learning-settings/save-repository-learning-setting/index.ts"
import { createLearningRun } from "../../../../repositories/learning-runs/create-learning-run/index.ts"
import { finishLearningRun } from "../../../../repositories/learning-runs/finish-learning-run/index.ts"
import { listLearningRuns } from "../../../../repositories/learning-runs/list-learning-runs/index.ts"
import { createLearningDecisionOperation } from "../../../../repositories/learning-decision-operations/create-learning-decision-operation/index.ts"
import { deleteLearningDecisionOperation } from "../../../../repositories/learning-decision-operations/delete-learning-decision-operation/index.ts"
import { isEffectiveAdministrator } from "../../../../repositories/memberships/is-effective-administrator/index.ts"
import { findActiveRepository } from "../../../../repositories/prototype-index/find-active-repository/index.ts"
import { lockRepositoryAdministratorAuthority } from "../../../../repositories/repository-access/lock-repository-administrator-authority/index.ts"
import { lockRepositoryAdministratorSession } from "../../../../repositories/repository-access/lock-repository-administrator-session/index.ts"
import { createSecurityAudit } from "../../../../repositories/security-audits/create-security-audit/index.ts"
import { readWithPersistedRepositoryScope } from "../../product/read-with-persisted-repository-scope/index.ts"
import type { resolveRepositoryScope } from "../../product/resolve-repository-scope/index.ts"
import { LearningsError } from "../errors.ts"
import { isDefinitiveDecisionRejection } from "../is-definitive-decision-rejection/index.ts"
import { runWithBoundedRetries } from "../../../../domains/identity/run-with-bounded-retries/index.ts"
import type { CurrentSessionDependencies } from "../../auth/types.ts"
import type { LearningsRouteDependencies } from "../types.ts"

export async function createLearningsRouteDependencies(
  environment: NodeJS.ProcessEnv,
  currentSession: CurrentSessionDependencies,
  logger: Logger,
  options: { scopeGitHubMembers?: boolean; source?: ReviewCommentLearningSource } = {},
): Promise<LearningsRouteDependencies> {
  const configuration = await readLearningConfiguration(environment)
  const applicationOrigin = environment.HUB_APPLICATION_ORIGIN
  const requiredDatabaseUrl = ((): string => {
    const databaseUrl = environment.DATABASE_URL
    if (!applicationOrigin || !databaseUrl) {
      throw new Error("HUB_APPLICATION_ORIGIN and DATABASE_URL are required for the Learnings API.")
    }
    return databaseUrl
  })()
  const source = options.source ?? createReviewCommentLearningSource(prisma, applicationOrigin)

  async function runRepositoryAuthorityTransaction<Result>(
    operation: (transaction: Prisma.TransactionClient) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await runWithBoundedRetries(
        () => prisma.$transaction(operation),
        (error) => classifyPrismaTransactionError(error) === "retryable",
      )
    } catch (error) {
      if (classifyPrismaTransactionError(error) === "retryable") {
        throw new LearningsError(
          503,
          "repository_authority_unavailable",
          "Repository access is temporarily unavailable. Try again.",
          { cause: error },
        )
      }
      throw error
    }
  }

  function findRepository(
    viewer: Parameters<typeof resolveRepositoryScope>[0],
    repositoryId: string,
  ) {
    return readWithPersistedRepositoryScope(
      prisma,
      viewer,
      options.scopeGitHubMembers ?? false,
      (scope) => findActiveRepository(prisma, repositoryId, scope),
    )
  }

  async function getCopilot() {
    const connection = await getCopilotConnection(prisma)
    const state = await getCopilotConnectionState(prisma)
    if (!state) throw new Error("The Copilot connection state is unavailable.")
    const status = getCopilotConnectionStatus(
      connection
        ? {
            connectedBy: {
              login: connection.connectedByMembership.user.profile?.login ?? null,
              membershipId: connection.connectedByMembershipId,
              name: connection.connectedByMembership.user.profile?.name ?? null,
            },
            credentialDigest: connection.credentialDigest,
            credentialProvider: connection.credentialProvider,
            verifiedAt: connection.verifiedAt,
          }
        : null,
      configuration.copilotCredentialProvider,
      connection
        ? await isEffectiveAdministrator(prisma, connection.connectedByMembershipId)
        : false,
      {
        credentialDigest: state.refusedCredentialDigest,
        credentialProvider: state.refusedCredentialProvider,
        refusedAt: state.refusedAt,
      },
    )
    if (status.refusedAt) {
      return { state: "refused" as const, refusedAt: status.refusedAt.toISOString() }
    }
    return status.connected
      ? { state: "connected" as const, connectedBy: status.connectedBy?.login ?? null }
      : { state: "not-connected" as const }
  }

  async function findStoreLocation(
    database: Pick<Prisma.TransactionClient, "repository">,
    repositoryId: string,
  ): Promise<{ repositoryScope: string; soloDirectory?: string }> {
    if (!configuration.learningDatabaseUrl) {
      const solo = await findSoloLearningStore(database, repositoryId)
      if (solo) return { repositoryScope: solo.repositoryScope, soloDirectory: solo.directory }
    }
    return { repositoryScope: await getLearningRepositoryScope(database, repositoryId) }
  }

  async function storeLocationStillMatches(
    database: Pick<Prisma.TransactionClient, "repository">,
    repositoryId: string,
    location: { repositoryScope: string; soloDirectory?: string },
  ) {
    if (!location.soloDirectory) {
      return location.repositoryScope === (await getLearningRepositoryScope(database, repositoryId))
    }
    const solo = await findSoloLearningStore(database, repositoryId)
    return (
      solo?.directory === location.soloDirectory &&
      solo?.repositoryScope === location.repositoryScope
    )
  }

  async function needsLocalLearningSetup(repositoryId: string) {
    if (configuration.learningDatabaseUrl) return false
    const repository = await prisma.repository.findUnique({
      where: { id: repositoryId },
      select: { githubRepositoryId: true, localPath: true },
    })
    if (!repository?.localPath || repository.githubRepositoryId !== null) return false
    try {
      await lstat(resolve(repository.localPath, ".replica", "learning", "config.json"))
      return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return true
      throw error
    }
  }

  async function readInScope<Result>(
    repositoryId: string,
    read: (location: { repositoryScope: string; soloDirectory?: string }) => Promise<Result>,
  ) {
    const location = await findStoreLocation(prisma, repositoryId)
    const result = await read(location)
    const current = await findStoreLocation(prisma, repositoryId)
    if (
      location.repositoryScope !== current.repositoryScope ||
      location.soloDirectory !== current.soloDirectory
    ) {
      throw new LearningCommandError(
        "repository_scope_unavailable",
        "The repository learning scope changed. Try again.",
      )
    }
    return result
  }

  async function getLearningSettings(repositoryId: string) {
    const setting = await getRepositoryLearningSetting(prisma, repositoryId)
    return {
      notes: {
        allowed: Boolean(setting?.noteGrantId),
        changedBy: setting?.notesChangedByMembership?.user.profile?.login ?? null,
        changedAt: setting?.notesChangedAt?.toISOString() ?? null,
      },
      reviewComments: {
        allowed: !(setting?.reviewCommentsTurnedOff ?? false),
        changedBy: setting?.reviewCommentsChangedByMembership?.user.profile?.login ?? null,
        changedAt: setting?.reviewCommentsChangedAt?.toISOString() ?? null,
      },
    }
  }

  async function changeLearningSettings(input: {
    repositoryId: string
    actor: string
    actorMembershipId: string
    sessionDigest: string
    notes?: boolean
    reviewComments?: boolean
  }) {
    async function deny(): Promise<never> {
      await createSecurityAudit(prisma, {
        id: randomUUID(),
        type: "repository_administration_denied",
        actorMembershipId: input.actorMembershipId,
        operation: "learning_settings",
        reason: "authority_missing",
        repositoryId: input.repositoryId,
      })
      throw new LearningsError(
        403,
        "repository_administrator_required",
        "Repository administrator access is required.",
      )
    }
    function withAuthority<Result>(
      operation: (transaction: Prisma.TransactionClient) => Promise<Result>,
    ) {
      return runRepositoryAuthorityTransaction(async (transaction) =>
        (await lockRepositoryAdministratorSession(transaction, {
          membershipId: input.actorMembershipId,
          repositoryId: input.repositoryId,
          sessionDigest: input.sessionDigest,
        }))
          ? { value: await operation(transaction) }
          : null,
      )
    }

    await withLearningExecutionLock({
      databaseUrl: requiredDatabaseUrl,
      protectSessionAuthority: true,
      run: async (signal) => {
        const access = await withAuthority(async (transaction) => ({
          repositoryScope: await getLearningRepositoryScope(transaction, input.repositoryId),
          setting: await getRepositoryLearningSetting(transaction, input.repositoryId),
        }))
        if (!access) return deny()
        const { repositoryScope, setting } = access.value

        if (
          input.reviewComments !== undefined &&
          input.reviewComments !== !(setting?.reviewCommentsTurnedOff ?? false)
        ) {
          const saved = await withAuthority((transaction) =>
            saveRepositoryLearningSetting(transaction, input.repositoryId, {
              reviewCommentsTurnedOff: !input.reviewComments,
              reviewCommentsChangedAt: new Date(),
              reviewCommentsChangedByMembershipId: input.actorMembershipId,
            }),
          )
          if (!saved) return deny()
        }

        const grantId = setting?.noteGrantId ?? null
        if (input.notes !== undefined) {
          const nextGrantId = await changePickAndPolishConsent({
            ...configuration,
            actor: input.actor,
            allowed: input.notes,
            grantId,
            repositoryId: input.repositoryId,
            repositoryScope,
            signal,
          })
          if (nextGrantId === grantId) return
          const saved = await withAuthority((transaction) =>
            saveRepositoryLearningSetting(transaction, input.repositoryId, {
              noteGrantId: nextGrantId,
              notesChangedAt: new Date(),
              notesChangedByMembershipId: input.actorMembershipId,
            }),
          )
          if (!saved) return deny()
        }
      },
    })
    return getLearningSettings(input.repositoryId)
  }

  return {
    applicationOrigin,
    automaticRunsEnabled: configuration.automaticRuns,
    currentSession,
    authorizeRepositoryAdministration: (input) =>
      runRepositoryAuthorityTransaction((transaction) =>
        lockRepositoryAdministratorAuthority(transaction, input),
      ),
    auditRepositoryAdministrationDenial: async ({ actorMembershipId, operation, repositoryId }) => {
      await createSecurityAudit(prisma, {
        id: randomUUID(),
        type: "repository_administration_denied",
        actorMembershipId,
        operation,
        reason: "authority_missing",
        repositoryId,
      })
    },
    findRepository,
    getOverview: async ({ repositoryId, viewer }) => {
      let solo = false
      try {
        return await readInScope(repositoryId, async (location) => {
          solo = location.soloDirectory !== undefined
          const overview = await getLearningOverview({
            ...configuration,
            ...location,
            evidenceSource: source,
            repositoryId,
            viewer,
          })
          return { ...overview, solo, localLearningSetupNeeded: false }
        })
      } catch (error) {
        if (!(error instanceof LearningCommandError)) throw error
        if (error.code === "repository_scope_unavailable") {
          if (!(await needsLocalLearningSetup(repositoryId))) throw error
          return {
            loadError: null,
            solo: true,
            localLearningSetupNeeded: true,
            identityReviewCount: 0,
            suggestions: [],
            learnings: [],
            rejected: [],
            recall: { text: "", count: 0 },
          }
        }
        logger.warn(
          { learningFailureCode: error.code, repositoryId },
          "Repository learning overview failed",
        )
        return {
          loadError: "Hub could not read this repository's learning store.",
          solo,
          localLearningSetupNeeded: false,
          identityReviewCount: 0,
          suggestions: [],
          learnings: [],
          rejected: [],
          recall: { text: "", count: 0 },
        }
      }
    },
    getHistory: async ({ repositoryId, learningId }) => {
      return readInScope(repositoryId, (location) =>
        getLearningHistory({
          ...configuration,
          ...location,
          evidenceSource: source,
          learningId,
          repositoryId,
        }),
      )
    },
    getLearningSettings,
    changeLearningSettings,
    getCopilot,
    listRuns: (repositoryId) => listLearningRuns(prisma, repositoryId, new Date()),
    listActivity: (repositoryId, from) =>
      readInScope(repositoryId, (location) =>
        location.soloDirectory
          ? listLocalLearningActivity(location.soloDirectory, from)
          : Promise.resolve([]),
      ),
    requestRun: async ({ actorMembershipId, repositoryId, requestedById, sessionDigest }) => {
      if ((await findStoreLocation(prisma, repositoryId)).soloDirectory) {
        throw new LearningsError(
          409,
          "learning_run_unavailable",
          "Solo looks for learnings after each agent session.",
        )
      }
      if (
        !(await runRepositoryAuthorityTransaction((transaction) =>
          lockRepositoryAdministratorSession(transaction, {
            membershipId: actorMembershipId,
            repositoryId,
            sessionDigest,
          }),
        ))
      ) {
        await createSecurityAudit(prisma, {
          id: randomUUID(),
          type: "repository_administration_denied",
          actorMembershipId,
          operation: "learning_run",
          reason: "authority_missing",
          repositoryId,
        })
        throw new LearningsError(
          403,
          "repository_administrator_required",
          "Repository administrator access is required.",
        )
      }
      const repositoryScope = await getLearningRepositoryScope(prisma, repositoryId)
      if ((await getCopilot()).state !== "connected") {
        throw new LearningsError(
          409,
          "copilot_not_connected",
          "Connect Copilot before looking for learnings.",
        )
      }
      const setting = await getRepositoryLearningSetting(prisma, repositoryId)
      let snapshot: Awaited<
        ReturnType<ReviewCommentLearningSource["captureCompleteSnapshot"]>
      > | null
      try {
        snapshot = setting?.reviewCommentsTurnedOff
          ? null
          : await source.captureCompleteSnapshot({ repositoryId })
      } catch (error) {
        if (
          error instanceof LearningCommandError &&
          error.code === "repository_scope_unavailable"
        ) {
          throw error
        }
        if (error instanceof ReviewCommentError && error.code === "not_found") {
          throw new LearningsError(404, "repository_not_found", "Repository not found.", {
            cause: error,
          })
        }
        throw new LearningsError(
          409,
          "review_snapshot_unavailable",
          "Hub could not capture a complete repository review snapshot.",
          { cause: error },
        )
      }
      const requested = await runRepositoryAuthorityTransaction(async (transaction) => {
        if (
          !(await lockRepositoryAdministratorSession(transaction, {
            membershipId: actorMembershipId,
            repositoryId,
            sessionDigest,
          }))
        ) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "repository_administration_denied",
            actorMembershipId,
            operation: "learning_run",
            reason: "authority_missing",
            repositoryId,
          })
          return null
        }
        if (
          (snapshot?.repositoryScope ?? repositoryScope) !==
          (await getLearningRepositoryScope(transaction, repositoryId))
        ) {
          throw new LearningCommandError(
            "repository_scope_unavailable",
            "The repository learning scope changed. Try again.",
          )
        }
        const result = await createLearningRun(transaction, {
          repositoryId,
          requestedById,
          requestedByMembershipId: actorMembershipId,
          reviewCommentsDue: snapshot !== null,
          snapshotDigest: snapshot?.digest ?? null,
          reviewActivitySnapshot: snapshot?.reviewActivitySnapshot ?? {},
        })
        if (result.created || result.promoted) {
          await createSecurityAudit(transaction, {
            id: randomUUID(),
            type: "learning_run",
            actorMembershipId,
            outcome: "requested",
            repositoryId,
            runId: result.run.id,
          })
        }
        return result
      })
      if (!requested) {
        throw new LearningsError(
          403,
          "repository_administrator_required",
          "Repository administrator access is required.",
        )
      }
      const { run, created, promoted } = requested
      const queue = createJobQueue({ name: "on-demand", databaseUrl: requiredDatabaseUrl, logger })
      try {
        await enqueueJob(
          queue,
          learningRunJob,
          { runId: run.id },
          { jobId: `learning-run-${run.id}` },
        )
      } catch (error) {
        if (created || promoted) {
          await finishLearningRun(prisma, run.id, {
            state: "FAILED",
            failureCode: "enqueue_failed",
            failureSummary: "Hub could not queue this learning run.",
            finishedAt: new Date(),
          })
          await createSecurityAudit(prisma, {
            id: randomUUID(),
            type: "learning_run",
            actorMembershipId,
            outcome: "failed",
            reason: "enqueue_failed",
            repositoryId,
            runId: run.id,
          })
        }
        throw new LearningsError(
          503,
          "learning_run_unavailable",
          "Hub could not queue this learning run.",
          { cause: error },
        )
      } finally {
        await queue.close()
      }
      return {
        notice:
          created || promoted ? "Learning run requested." : "Learning run already in progress.",
      }
    },
    redactComment: async ({ repositoryId, commentId, actorLogin }) => {
      const queue = createJobQueue({ name: "on-demand", databaseUrl: requiredDatabaseUrl, logger })
      try {
        await enqueueJob(
          queue,
          redactReviewCommentJob,
          {
            repositoryId,
            commentId,
            actor: `human:${actorLogin}`,
          },
          { jobId: `learning-redact-${repositoryId}-${commentId}` },
        )
      } catch (error) {
        logger.warn(
          {
            errorType: error instanceof Error ? error.name : "UnknownError",
            repositoryId,
            commentId,
          },
          "Review comment was deleted but its learning redaction could not be queued",
        )
      } finally {
        await queue.close()
      }
    },
    serializeReviewCommentDeletion: (operation) =>
      withLearningExecutionLock({
        databaseUrl: requiredDatabaseUrl,
        run: () => operation(),
      }),
    decide: async ({ actorMembershipId, sessionDigest, ...input }) => {
      const viewer: Parameters<typeof resolveRepositoryScope>[0] = {
        membershipId: actorMembershipId,
        role: "ADMINISTRATOR",
        sessionProvider: null,
      }
      const operationId = randomUUID()
      let operationCreated = false
      try {
        const result = await withLearningExecutionLock({
          databaseUrl: requiredDatabaseUrl,
          protectSessionAuthority: true,
          run: async (signal) => {
            if (!(await findRepository(viewer, input.repositoryId))) {
              throw new LearningsError(404, "repository_not_found", "Repository not found.")
            }
            const location = await findStoreLocation(prisma, input.repositoryId)
            const authorized = await runRepositoryAuthorityTransaction(async (transaction) => {
              if (
                !(await lockRepositoryAdministratorSession(transaction, {
                  membershipId: actorMembershipId,
                  repositoryId: input.repositoryId,
                  sessionDigest,
                }))
              ) {
                return false
              }
              if (!(await storeLocationStillMatches(transaction, input.repositoryId, location))) {
                throw new LearningCommandError(
                  "repository_scope_unavailable",
                  "The repository learning scope changed. Try again.",
                )
              }
              await createLearningDecisionOperation(transaction, {
                id: operationId,
                actorMembershipId,
                decision: input.decision.decision,
                learningId: input.learningId,
                repositoryId: input.repositoryId,
              })
              await createSecurityAudit(transaction, {
                id: randomUUID(),
                type: "learning_decision",
                actorMembershipId,
                decision: input.decision.decision,
                learningId: input.learningId,
                operationId,
                outcome: "requested",
                repositoryId: input.repositoryId,
              })
              return location
            })
            if (!authorized) {
              await createSecurityAudit(prisma, {
                id: randomUUID(),
                type: "repository_administration_denied",
                actorMembershipId,
                operation: "learning_decision",
                reason: "authority_missing",
                repositoryId: input.repositoryId,
              })
              throw new LearningsError(
                403,
                "repository_administrator_required",
                "Repository administrator access is required.",
              )
            }
            operationCreated = true
            return executeLearningDecision({
              ...configuration,
              ...input,
              ...authorized,
              operationId,
              signal,
            })
          },
        })
        try {
          await prisma.$transaction(async (transaction) => {
            const claimed = await deleteLearningDecisionOperation(transaction, operationId)
            if (claimed.count !== 1) return
            await createSecurityAudit(transaction, {
              id: randomUUID(),
              type: "learning_decision",
              actorMembershipId,
              decision: input.decision.decision,
              learningId: input.learningId,
              operationId,
              outcome: "succeeded",
              repositoryId: input.repositoryId,
            })
          })
        } catch (error) {
          logger.error(
            {
              errorType: error instanceof Error ? error.name : "UnknownError",
              learningId: input.learningId,
              repositoryId: input.repositoryId,
            },
            "The learning decision succeeded but its security audit could not be saved",
          )
          throw error
        }
        return result
      } catch (error) {
        const definitiveRejection = operationCreated && isDefinitiveDecisionRejection(error)
        if (definitiveRejection) {
          await prisma.$transaction(async (transaction) => {
            const claimed = await deleteLearningDecisionOperation(transaction, operationId)
            if (claimed.count !== 1) return
            await createSecurityAudit(transaction, {
              id: randomUUID(),
              type: "learning_decision",
              actorMembershipId,
              decision: input.decision.decision,
              learningId: input.learningId,
              operationId,
              outcome: "failed",
              reason:
                error instanceof LearningCommandError || error instanceof LearningsError
                  ? error.code.slice(0, 100)
                  : "decision_rejected",
              repositoryId: input.repositoryId,
            })
          })
        }
        if (
          operationCreated &&
          error instanceof LearningCommandError &&
          !(await findRepository(viewer, input.repositoryId))
        ) {
          throw new LearningsError(404, "repository_not_found", "Repository not found.", {
            cause: error,
          })
        }
        if (
          !definitiveRejection &&
          error instanceof Error &&
          error.message === "Another learning operation is still running."
        ) {
          throw new LearningsError(
            409,
            "learning_execution_busy",
            "Another learning operation is still running.",
            { cause: error },
          )
        }
        throw error
      }
    },
  }
}
