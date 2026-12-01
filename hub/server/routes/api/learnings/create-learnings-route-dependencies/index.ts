import { readShareableLearnings } from "../../../../domains/learning/read-shareable-learnings/index.ts"
import { findLatestLearningUpdateResult } from "../../../../repositories/learning-update-runs/find-latest-learning-update-result/index.ts"
import { findHostedLearningRepository } from "../../../../repositories/learning-shares/find-hosted-learning-repository/index.ts"
import { LearningExecutionBusyError } from "../../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { listLearningShares } from "../../../../repositories/learning-shares/list-learning-shares/index.ts"
import { saveLearningShare } from "../../../../repositories/learning-shares/save-learning-share/index.ts"
import { withdrawLearningShare } from "../../../../repositories/learning-shares/withdraw-learning-share/index.ts"
import { getAppliedLearnings } from "../../../../domains/learning/get-applied-learnings/index.ts"
import type { ArtifactStorage } from "../../../../domains/artifacts/create-artifact-storage/types.ts"
import { findConsentedAgentScreenshots } from "../../../../repositories/agent-screenshots/find-consented-agent-screenshots/index.ts"
import type { JobDefinition } from "../../../../integrations/bullmq/types.ts"
import { changeEvaluationConsent } from "../../../../domains/learning/change-evaluation-consent/index.ts"
import { deleteAgentScreenshotsJob } from "../../../../domains/learning/jobs/delete-agent-screenshots.ts"
import { getRepositoryEvaluationSetting } from "../../../../repositories/evaluation-settings/get-repository-evaluation-setting/index.ts"
import { sumLearningEvaluationCredits } from "../../../../repositories/learning-evaluation-runs/sum-learning-evaluation-credits/index.ts"
import { initializeEvaluationSetting } from "../../../../repositories/evaluation-settings/initialize-evaluation-setting/index.ts"
import { saveRepositoryEvaluationSetting } from "../../../../repositories/evaluation-settings/save-repository-evaluation-setting/index.ts"
import { updateEvaluationBudget } from "../../../../repositories/evaluation-settings/update-evaluation-budget/index.ts"
import { lockAdministratorHubSession } from "../../../../repositories/hub-sessions/lock-administrator-hub-session/index.ts"
import { startOfUtcMonth } from "../../../../utils/start-of-utc-month/index.ts"
import { listSuccessfulCommitBuilds } from "../../../../repositories/prototype-index/list-successful-commit-builds/index.ts"
import { consentedScreenshot } from "../../../../domains/learning/consented-screenshot/index.ts"
import { consentedScreenshotPair } from "../../../../domains/learning/consented-screenshot-pair/index.ts"
import { randomUUID } from "node:crypto"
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
import { recordFinishedLearningRun } from "../../../../domains/learning/record-finished-learning-run/index.ts"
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
import { getReviewCommentConsent } from "../../../../repositories/learning-settings/get-review-comment-consent/index.ts"
import { saveRepositoryLearningSetting } from "../../../../repositories/learning-settings/save-repository-learning-setting/index.ts"
import { createLearningRun } from "../../../../repositories/learning-runs/create-learning-run/index.ts"
import { finishLearningRun } from "../../../../repositories/learning-runs/finish-learning-run/index.ts"
import { listLearningRuns } from "../../../../repositories/learning-runs/list-learning-runs/index.ts"
import { listLearningActivityDays } from "../../../../repositories/learning-activity-days/list-learning-activity-days/index.ts"
import { listLearningActivityWithLastRuns } from "../../../../repositories/learning-activity-days/list-learning-activity-with-last-runs/index.ts"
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

const sharedSourceConcurrency = 4
const sharedSourceTimeoutMs = 10_000

export async function createLearningsRouteDependencies(
  environment: NodeJS.ProcessEnv,
  currentSession: CurrentSessionDependencies,
  logger: Logger,
  options: {
    artifactStorage?: Pick<ArtifactStorage, "read">
    scopeGitHubMembers?: boolean
    source?: ReviewCommentLearningSource
  } = {},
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
  ): Promise<{ repositoryScope: string; soloDirectory?: string; soloStoreKey?: string }> {
    if (!configuration.learningDatabaseUrl) {
      const solo = await findSoloLearningStore(database, repositoryId, configuration)
      if (solo)
        return {
          repositoryScope: solo.repositoryScope,
          soloDirectory: solo.directory,
          soloStoreKey: solo.storeKey,
        }
    }
    return { repositoryScope: await getLearningRepositoryScope(database, repositoryId) }
  }

  async function readInScope<Result>(
    repositoryId: string,
    read: (location: Awaited<ReturnType<typeof findStoreLocation>>) => Promise<Result>,
  ) {
    const location = await findStoreLocation(prisma, repositoryId)
    const result = await read(location)
    const current = await findStoreLocation(prisma, repositoryId)
    if (
      location.repositoryScope !== current.repositoryScope ||
      location.soloStoreKey !== current.soloStoreKey
    ) {
      throw new LearningCommandError(
        "repository_scope_unavailable",
        "The repository learning scope changed. Try again.",
      )
    }
    return result
  }

  /**
   * Reads the learnings other repositories share, straight from each source store, so a
   * learning that was retired or stopped reaching agents there stops being shared too. A
   * source Hub cannot read is skipped rather than hiding this repository's own learnings.
   */
  async function readSharedLearnings(
    shares: Awaited<ReturnType<typeof listLearningShares>>,
    signal: AbortSignal,
  ) {
    const sources = new Map<string, Map<string, string>>()
    for (const share of shares) {
      const source = sources.get(share.repositoryId) ?? new Map<string, string>()
      source.set(share.learningId, share.digest)
      sources.set(share.repositoryId, source)
    }
    async function readSource([sourceId, sourceShares]: [string, Map<string, string>]) {
      try {
        const records = await readShareableLearnings({
          ...configuration,
          learningIds: [...sourceShares.keys()],
          repositoryId: sourceId,
          repositoryScope: await getLearningRepositoryScope(prisma, sourceId),
          timeoutMs: sharedSourceTimeoutMs,
          signal,
        })
        return records.flatMap((record) => {
          const digest = sourceShares.get(record.id)
          return digest && record.digest === digest
            ? [{ record, repositoryId: sourceId, digest }]
            : []
        })
      } catch (error) {
        // Any failure stays with its source, so one broken store cannot take down the
        // Learnings page of every repository it shares with.
        logger.warn(
          {
            learningFailureCode: error instanceof LearningCommandError ? error.code : "unexpected",
            repositoryId: sourceId,
          },
          "Shared learnings could not be read",
        )
        return []
      }
    }
    // A few sources at a time, each with a short deadline, so stalled stores cannot hold
    // the page for minutes or start one process per repository at once.
    const entries = [...sources]
    const shared = []
    for (let start = 0; start < entries.length; start += sharedSourceConcurrency) {
      if (signal.aborted) break
      const batch = entries.slice(start, start + sharedSourceConcurrency)
      shared.push(...(await Promise.all(batch.map(readSource))).flat())
    }
    // Recheck the saved decisions and source repository visibility after loading.
    if (!shared.length) return []
    const active = await listLearningShares(
      prisma,
      shared.map(({ record, repositoryId, digest }) => ({
        repositoryId,
        learningId: record.id,
        digest,
      })),
    )
    const wording = new Map(
      shared.map(({ record, repositoryId, digest }) => [
        `${repositoryId}:${record.id}:${digest}`,
        record,
      ]),
    )
    return active.flatMap((share) => {
      const record = wording.get(`${share.repositoryId}:${share.learningId}:${share.digest}`)
      return record
        ? [
            {
              id: record.id,
              reviewBefore: record.reviewBefore,
              title: record.title,
              content: record.content,
              status: "recalled" as const,
              source: share.repository.nameWithOwner,
              sharedBy: share.sharedByMembership?.user.profile?.login ?? null,
              sharedAt: share.sharedAt.toISOString(),
            },
          ]
        : []
    })
  }

  async function isScreenshotGrantActive({
    repositoryId,
    grantId,
  }: {
    repositoryId: string
    grantId: string
  }) {
    const setting = await getRepositoryEvaluationSetting(prisma, repositoryId)
    return Boolean(setting?.enabled && setting.screenshotGrantId === grantId)
  }

  async function prepareHistory({
    repositoryId,
    learningId,
  }: {
    repositoryId: string
    learningId: string
  }) {
    return readInScope(repositoryId, async (location) => {
      const { reviewableUpdate, ...history } = await getLearningHistory({
        ...configuration,
        ...location,
        evidenceSource: source,
        learningId,
        repositoryId,
      })
      const scored = [
        ...history.outcomes,
        ...history.earlierGuidance.flatMap((guidance) => guidance.outcomes),
        ...history.updates.flatMap((update) => update.support),
      ]
      const builds = await listSuccessfulCommitBuilds(prisma, {
        repositoryId,
        commitShas: [...new Set(scored.map((outcome) => outcome.commitSha))],
      })
      const lastCheck =
        reviewableUpdate && !location.soloDirectory && !history.updates.length
          ? await findLatestLearningUpdateResult(prisma, { repositoryId, memoryId: learningId })
          : null
      const captured = await findConsented(repositoryId, scored)
      function buildOf({
        commitSha,
        prototypeId,
      }: Pick<(typeof scored)[number], "commitSha" | "prototypeId">) {
        return builds.find(
          (candidate) =>
            candidate.commitSha === commitSha &&
            (prototypeId === null || candidate.prototypeId === prototypeId),
        )
      }
      // Scope and reader authorization may take time. Even re-enabling screenshots
      // creates a new grant; it cannot make wording from this old grant visible.
      return async function currentHistory() {
        const consented =
          captured && (await isScreenshotGrantActive({ repositoryId, grantId: captured.grantId }))
            ? captured
            : null
        // The scorer's words may describe a screenshot that consent no longer covers.
        function withheld({ before, after }: Pick<(typeof scored)[number], "before" | "after">) {
          return Boolean(
            (before && !consentedScreenshot(consented, before)) ||
            (after && !consentedScreenshot(consented, after)),
          )
        }
        // A score with no Build left to show is hidden rather than shown without context.
        function shown(outcomes: typeof scored) {
          return outcomes.flatMap((reported) => {
            const { commitSha, prototypeId, before, after, ...outcome } = reported
            const build = buildOf({ commitSha, prototypeId })
            if (!build) return []
            return [
              {
                ...outcome,
                ...(withheld(reported) ? { reasoning: "", issue: null } : {}),
                build: {
                  prototypeId: build.prototypeId,
                  prototypeName: build.prototypeName,
                  number: build.number,
                },
                ...consentedScreenshotPair(consented, { before, after }),
              },
            ]
          })
        }
        // Suggested wording is written from its supporting scores, so it may repeat what a
        // hidden Build or a withdrawn screenshot showed.
        const updates = history.updates.flatMap((update) =>
          update.support.every((outcome) => buildOf(outcome) && !withheld(outcome))
            ? [{ ...update, support: shown(update.support).map(({ build }) => build) }]
            : [],
        )
        return {
          ...history,
          updateNeedsMoreEvidence: lastCheck === "insufficient_evidence",
          outcomes: shown(history.outcomes),
          earlierGuidance: history.earlierGuidance.map((guidance) => ({
            ...guidance,
            outcomes: shown(guidance.outcomes),
          })),
          updates,
        }
      }
    })
  }

  async function findConsented(
    repositoryId: string,
    items: Array<{ before?: { sha256: string }; after?: { sha256: string } }>,
  ) {
    const digests = items.flatMap(({ before, after }) =>
      [before, after].flatMap((screenshot) => (screenshot ? [screenshot.sha256] : [])),
    )
    if (!digests.length || !options.artifactStorage) return null
    return findConsentedAgentScreenshots(prisma, { repositoryId, sha256s: digests })
  }

  async function enqueueOnDemand<Payload>(
    definition: JobDefinition<Payload>,
    payload: Payload,
    jobId: string,
  ) {
    const queue = createJobQueue({ name: "on-demand", databaseUrl: requiredDatabaseUrl, logger })
    try {
      await enqueueJob(queue, definition, payload, { jobId })
    } finally {
      await queue.close()
    }
  }

  /**
   * Queues removal of the screenshots a withdrawn grant allowed. A failed enqueue is only
   * logged because the worker's recovery pass finds every withdrawn grant again.
   */
  async function queueScreenshotDeletion(repositoryId: string, grantId: string) {
    try {
      await enqueueOnDemand(
        deleteAgentScreenshotsJob,
        { repositoryId, grantId },
        `learning-screenshots-${repositoryId}-${grantId}`,
      )
    } catch (error) {
      logger.warn(
        { errorType: error instanceof Error ? error.name : "UnknownError", repositoryId },
        "Screenshot consent was withdrawn but its screenshot removal could not be queued",
      )
    }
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
    getOverview: async ({ repositoryId, viewer, includeShareEligibility }) => {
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
          const canShareAcrossHub =
            !solo && !!(await findHostedLearningRepository(prisma, repositoryId))
          const shares = canShareAcrossHub ? await listLearningShares(prisma) : []
          const sharedCandidates = shares
            .filter((item) => item.repositoryId !== repositoryId)
            .map(({ repositoryId, learningId, digest }) => ({ repositoryId, learningId, digest }))
          const own = new Map(
            shares
              .filter((item) => item.repositoryId === repositoryId)
              .map((item) => [item.learningId, item.digest]),
          )
          const ids = overview.learnings
            .filter(
              (item) =>
                canShareAcrossHub &&
                (includeShareEligibility || own.has(item.id)) &&
                item.content !== null &&
                (item.status === "recalled" || item.status === "budget-excluded"),
            )
            .map((item) => item.id)
          const eligible = ids.length
            ? await readShareableLearnings({
                ...configuration,
                repositoryId,
                repositoryScope: location.repositoryScope,
                learningIds: ids,
              })
            : []
          const publishable = new Map(eligible.map((record) => [record.id, record.digest]))
          return {
            ...overview,
            canShareAcrossHub,
            sharedCandidates,
            learnings: overview.learnings.map((item) => ({
              ...item,
              shareable: !!item.digest && publishable.get(item.id) === item.digest,
              shared: !!item.digest && own.get(item.id) === item.digest,
            })),
            // The old digest can no longer publish this learning, but its source
            // administrators can still withdraw the saved publication decision.
            rejected: overview.rejected.map((item) => ({ ...item, shared: own.has(item.id) })),
            solo,
            localLearningSetupNeeded: false,
          }
        })
      } catch (error) {
        if (!(error instanceof LearningCommandError)) throw error
        if (error.code === "repository_scope_unavailable") throw error
        if (
          ["solo_setup_required", "solo_identity_unresolved", "solo_store_unusable"].includes(
            error.code,
          )
        ) {
          const needsSetup = error.code === "solo_setup_required"
          return {
            loadError: needsSetup ? null : error.message,
            solo: true,
            localLearningSetupNeeded: needsSetup,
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
    withSharedLearnings: async (repositoryId, candidates, send) => {
      if (!candidates.length) return send(() => [])
      try {
        // Keep the source decisions and their evidence stable until serialization,
        // including the recipient's last session/authority checks.
        await withLearningExecutionLock({
          databaseUrl: requiredDatabaseUrl,
          publication: true,
          run: async (signal) => {
            if (!(await findHostedLearningRepository(prisma, repositoryId))) return send(() => [])
            const shares = await listLearningShares(
              prisma,
              candidates.filter((candidate) => candidate.repositoryId !== repositoryId),
            )
            const reads = AbortSignal.any([signal, AbortSignal.timeout(sharedSourceTimeoutMs)])
            const records = await readSharedLearnings(shares, reads)
            return send(() => {
              signal.throwIfAborted()
              const now = Date.now()
              return records.flatMap(({ reviewBefore, ...record }) =>
                reviewBefore === null || Date.parse(reviewBefore) > now ? [record] : [],
              )
            })
          },
        })
      } catch (error) {
        if (!(error instanceof LearningExecutionBusyError)) throw error
        // The repository's own library remains usable while a writer has the fence.
        await send(() => [])
      }
    },
    share: async (input) => {
      const { actorMembershipId, learningId, repositoryId, sessionDigest } = input
      const result = await withLearningExecutionLock({
        databaseUrl: requiredDatabaseUrl,
        protectSessionAuthority: true,
        run: async (signal) => {
          const location = await findStoreLocation(prisma, repositoryId)
          if (location.soloDirectory || !(await findHostedLearningRepository(prisma, repositoryId)))
            throw new LearningsError(
              409,
              "learning_not_shareable",
              "Local learnings cannot be shared across Hub.",
            )
          if (input.shared) {
            const records = await readShareableLearnings({
              ...configuration,
              repositoryId,
              repositoryScope: location.repositoryScope,
              learningIds: [learningId],
              signal,
            })
            if (!records.some((item) => item.id === learningId && item.digest === input.digest))
              throw new LearningsError(
                409,
                "stale_review",
                "Only the current, accepted wording agents receive can be shared.",
              )
          }
          return runRepositoryAuthorityTransaction(async (transaction) => {
            signal.throwIfAborted()
            if (
              !(await lockRepositoryAdministratorSession(transaction, {
                membershipId: actorMembershipId,
                repositoryId,
                sessionDigest,
              })) ||
              !(await isEffectiveAdministrator(transaction, actorMembershipId))
            )
              return false
            if (
              !(await findHostedLearningRepository(transaction, repositoryId)) ||
              (await getLearningRepositoryScope(transaction, repositoryId)) !==
                location.repositoryScope
            )
              throw new LearningCommandError(
                "repository_scope_unavailable",
                "The repository learning scope changed. Try again.",
              )
            const change = {
              repositoryId,
              learningId,
              membershipId: actorMembershipId,
              at: new Date(),
            }
            if (input.shared)
              await saveLearningShare(transaction, { ...change, digest: input.digest })
            else await withdrawLearningShare(transaction, change)
            await createSecurityAudit(transaction, {
              id: randomUUID(),
              type: "learning_share",
              actorMembershipId,
              learningId,
              repositoryId,
              shared: input.shared,
            })
            return true
          })
        },
      })
      if (!result) {
        await createSecurityAudit(prisma, {
          id: randomUUID(),
          type: "repository_administration_denied",
          operation: "learning_share",
          actorMembershipId,
          repositoryId,
          reason: "authority_missing",
        })
        throw new LearningsError(
          403,
          "repository_administrator_required",
          "Hub and repository administrator access is required.",
        )
      }
      return { notice: input.shared ? "Shared across Hub." : "Stopped sharing across Hub." }
    },
    prepareHistory,
    getLearningSettings,
    changeLearningSettings,
    getAppliedLearnings: async ({ repositoryId, prototypeId, commitSha }) => {
      const builds = await listSuccessfulCommitBuilds(prisma, {
        repositoryId,
        commitShas: [commitSha],
      })
      if (!builds.some((build) => build.prototypeId === prototypeId)) return []
      const applied = await readInScope(repositoryId, (location) =>
        getAppliedLearnings({
          ...configuration,
          ...location,
          commitSha,
          prototypeId,
          repositoryId,
        }),
      )
      const consented = await findConsented(repositoryId, applied)
      return applied.map(({ before, after, ...learning }) => ({
        ...learning,
        ...consentedScreenshotPair(consented, { before, after }),
      }))
    },
    readScreenshot: async ({ repositoryId, sha256 }) => {
      if (!options.artifactStorage) return null
      const consented = await findConsentedAgentScreenshots(prisma, {
        repositoryId,
        sha256s: [sha256],
      })
      const storageKey = consented?.storageKeys.get(sha256)
      if (!consented || !storageKey) return null
      const result = await options.artifactStorage.read(storageKey)
      if (result.status === "ok") return { bytes: result.bytes, grantId: consented.grantId }
      if (result.status === "not-found") return null
      throw new Error(`Hub could not read an agent screenshot (${result.status}).`)
    },
    isScreenshotGrantActive,
    getEvaluationBudget: async (repositoryId) => {
      await getLearningRepositoryScope(prisma, repositoryId)
      const budget = await initializeEvaluationSetting(prisma)
      const used = await sumLearningEvaluationCredits(prisma, startOfUtcMonth(new Date()))
      return {
        // toFixed keeps tiny budgets in plain digits instead of forms like 1e-9.
        monthlyBudgetCredits: budget.monthlyBudgetCredits.toFixed(),
        usedCredits: used?.toFixed() ?? "0",
      }
    },
    getEvaluationSettings: async (repositoryId) => {
      const setting = await getRepositoryEvaluationSetting(prisma, repositoryId)
      return {
        enabled: setting?.enabled ?? false,
        screenshots: {
          allowed: Boolean(setting?.enabled && setting.screenshotGrantId),
          changedBy: setting?.screenshotsChangedByMembership?.user.profile?.login ?? null,
          changedAt: setting?.screenshotsChangedAt?.toISOString() ?? null,
        },
        ...(await getLearningSettings(repositoryId)),
      }
    },
    changeEvaluationSettings: async ({ actorMembershipId, sessionDigest, ...input }) => {
      async function deny(): Promise<never> {
        await createSecurityAudit(prisma, {
          id: randomUUID(),
          type: "repository_administration_denied",
          actorMembershipId,
          operation: "learning_settings",
          repositoryId: input.repositoryId,
          reason: "authority_missing",
        })
        throw new LearningsError(
          403,
          "repository_administrator_required",
          "Repository administrator access is required.",
        )
      }
      // Each step re-locks the person's session, so losing access between steps stops
      // the change rather than finishing it on authority they no longer hold.
      function withAuthority<Result>(
        operation: (transaction: Prisma.TransactionClient) => Promise<Result>,
      ) {
        return runRepositoryAuthorityTransaction(async (transaction) =>
          (await lockRepositoryAdministratorSession(transaction, {
            membershipId: actorMembershipId,
            repositoryId: input.repositoryId,
            sessionDigest,
          }))
            ? { value: await operation(transaction) }
            : null,
        )
      }
      try {
        // Consent lives in the learning store, so one change at a time keeps Hub's
        // record and the store's grant from drifting apart.
        await withLearningExecutionLock({
          databaseUrl: requiredDatabaseUrl,
          protectSessionAuthority: true,
          run: async (signal) => {
            const read = await withAuthority(async (transaction) => ({
              repositoryScope: await getLearningRepositoryScope(transaction, input.repositoryId),
              setting: await getRepositoryEvaluationSetting(transaction, input.repositoryId),
            }))
            if (!read) return deny()
            const { repositoryScope, setting } = read.value
            const enabled = input.enabled ?? setting?.enabled ?? false
            const grantId = setting?.screenshotGrantId ?? null
            // Screenshots only serve evaluations, so turning evaluations off withdraws
            // them too.
            const allowed = enabled && (input.screenshots ?? Boolean(grantId))
            if (input.screenshots && !enabled) {
              throw new LearningsError(
                409,
                "evaluations_disabled",
                "Turn on automated evaluations before allowing screenshots.",
              )
            }
            const evaluationGrantId = setting?.evaluationGrantId ?? null
            function changeConsent(
              source: "hub_review_comments" | "agent_screenshots",
              allowed: boolean,
              current: string | null,
            ) {
              return changeEvaluationConsent({
                ...configuration,
                actor: input.actor,
                allowed,
                grantId: current,
                repositoryId: input.repositoryId,
                repositoryScope,
                signal,
                source,
              })
            }
            function saveEnabled(next: string | null) {
              return withAuthority((transaction) =>
                saveRepositoryEvaluationSetting(transaction, input.repositoryId, {
                  enabled,
                  evaluationGrantId: next,
                }),
              )
            }
            function saveGrant(
              screenshotGrantId: string | null,
              retiringScreenshotGrantId: string | null,
            ) {
              return withAuthority((transaction) =>
                saveRepositoryEvaluationSetting(transaction, input.repositoryId, {
                  screenshotGrantId,
                  retiringScreenshotGrantId,
                  screenshotsChangedAt: new Date(),
                  screenshotsChangedByMembershipId: actorMembershipId,
                }),
              )
            }
            // Hide a withdrawn grant immediately and remember it until the store agrees.
            // A retry must finish this withdrawal before creating a replacement grant.
            let retiring = setting?.retiringScreenshotGrantId ?? null
            if (!enabled && setting?.enabled && !(await saveEnabled(evaluationGrantId)))
              return deny()
            if (!allowed && grantId) {
              retiring = grantId
              if (!(await saveGrant(null, retiring))) return deny()
            }
            if (enabled && (!setting?.enabled || !evaluationGrantId)) {
              const next = await changeConsent("hub_review_comments", true, null)
              if (!(await saveEnabled(next))) return deny()
            } else if (!enabled && evaluationGrantId) {
              await changeConsent("hub_review_comments", false, evaluationGrantId)
              if (!(await saveEnabled(null))) return deny()
            }
            if (retiring) {
              await changeConsent("agent_screenshots", false, retiring)
              const saved = await withAuthority((transaction) =>
                saveRepositoryEvaluationSetting(transaction, input.repositoryId, {
                  retiringScreenshotGrantId: null,
                }),
              )
              if (!saved) return deny()
              await queueScreenshotDeletion(input.repositoryId, retiring)
            }
            if (allowed && !grantId) {
              const next = await changeConsent("agent_screenshots", true, null)
              if (!(await saveGrant(next, null))) return deny()
            }
          },
        })
      } catch (error) {
        if (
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
      return { notice: "Learning settings saved." }
    },
    changeEvaluationBudget: async ({ actorMembershipId, sessionDigest, monthlyBudgetCredits }) => {
      const saved = await runRepositoryAuthorityTransaction(async (transaction) => {
        // Locking the session keeps a sign-out or demotion from landing mid-save.
        const session = await lockAdministratorHubSession(transaction, sessionDigest)
        if (session?.membershipId !== actorMembershipId) return false
        await updateEvaluationBudget(transaction, monthlyBudgetCredits)
        return true
      })
      if (!saved) {
        throw new LearningsError(
          403,
          "hub_administrator_required",
          "Hub administrator access is required.",
        )
      }
      return { notice: "Budget saved." }
    },
    getCopilot,
    listRuns: async (repositoryId) => {
      const [summary, consent] = await Promise.all([
        listLearningRuns(prisma, repositoryId, new Date()),
        configuration.automaticRuns
          ? getReviewCommentConsent(prisma, repositoryId, configuration.reviewCommentConsent)
          : null,
      ])
      return {
        ...summary,
        needsReviewConsent:
          !!consent &&
          !consent.turnedOff &&
          !consent.hubAdministrator &&
          !consent.repositoryGrantId,
      }
    },
    listHostedActivity: (repositoryId, from, through, includeLastRun) =>
      includeLastRun
        ? listLearningActivityWithLastRuns(prisma, repositoryId, from, through)
        : listLearningActivityDays(prisma, repositoryId, from, through),
    listLocalActivity: (repositoryId, from, through) =>
      readInScope(repositoryId, (location) =>
        location.soloDirectory
          ? listLocalLearningActivity(location.soloDirectory, from, through)
          : Promise.resolve([]),
      ),
    requestRun: async ({ actorMembershipId, repositoryId, requestedById, sessionDigest }) => {
      if ((await findStoreLocation(prisma, repositoryId)).soloDirectory) {
        throw new LearningsError(
          409,
          "learning_run_unavailable",
          "In local learning mode, your agent looks for learnings after each session.",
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
          await recordFinishedLearningRun(prisma, run.id, (transaction) =>
            finishLearningRun(transaction, run.id, {
              state: "FAILED",
              failureCode: "enqueue_failed",
              failureSummary: "Hub could not queue this learning run.",
              finishedAt: new Date(),
            }),
          )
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
              const current = await findStoreLocation(transaction, input.repositoryId)
              if (
                current.repositoryScope !== location.repositoryScope ||
                current.soloStoreKey !== location.soloStoreKey
              ) {
                throw new LearningCommandError(
                  "repository_scope_unavailable",
                  "The repository learning scope changed. Try again.",
                )
              }
              await createLearningDecisionOperation(transaction, {
                id: operationId,
                actorMembershipId,
                decision: input.decision.decision,
                ...("proposalId" in input.decision
                  ? { proposalId: input.decision.proposalId }
                  : {}),
                learningId: input.learningId,
                repositoryId: input.repositoryId,
                repositoryScope: location.repositoryScope,
                soloStoreKey: location.soloStoreKey ?? null,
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
            const decision = input.decision
            if (decision.decision === "apply_update" || decision.decision === "dismiss_update") {
              const currentHistory = await prepareHistory(input)
              const history = await currentHistory()
              if (!history.updates.some(({ id }) => id === decision.proposalId)) {
                throw new LearningCommandError(
                  "stale_review",
                  "That suggested update is no longer available for review.",
                )
              }
            }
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
