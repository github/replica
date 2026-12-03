import { createHash } from "node:crypto"

import { withTelemetrySpan } from "../../../integrations/opentelemetry/with-telemetry-span/index.ts"
import { DecisionModelError } from "../errors.ts"
import type { DecisionModelDependencies } from "../types.ts"
import { resolveDecisionRuntime } from "../resolve-decision-runtime/index.ts"

export async function evaluateBuildWithDecisionModel(
  input: { repositoryId: string; buildId: string; actorMembershipId: string },
  dependencies: DecisionModelDependencies,
) {
  return withTelemetrySpan(
    "decision.build.evaluate",
    {
      "replica.repository.id": input.repositoryId,
      "replica.build.id": input.buildId,
    },
    async () => {
      const authority = {
        membershipId: input.actorMembershipId,
        repositoryId: input.repositoryId,
      }
      // Authorize first so unauthorized requests cannot hold or contend for the repository lock.
      await dependencies.authorization.requireRepositoryAdministrator(authority)
      return dependencies.withRepositoryBudgetLock(input.repositoryId, async (signal) => {
        async function readEvaluationState() {
          await dependencies.authorization.requireRepositoryAdministrator(authority)
          const configuration = await dependencies.store.getConfiguration(input.repositoryId)
          if (!configuration?.enabled) {
            throw new DecisionModelError(
              409,
              "configuration_disabled",
              "Decision-model evaluation is not enabled for this repository.",
            )
          }
          const since = new Date(dependencies.now())
          since.setUTCDate(1)
          since.setUTCHours(0, 0, 0, 0)
          const usage = await dependencies.store.getMonthlyCommittedCredits(
            input.repositoryId,
            since,
          )
          if (Number(usage) >= Number(configuration.monthlyBudgetCredits)) {
            throw new DecisionModelError(
              409,
              "budget_exceeded",
              "The repository decision-model budget has been reached.",
            )
          }
          const promotion = await dependencies.store.getPromotion(input.repositoryId)
          if (!promotion) {
            throw new DecisionModelError(
              409,
              "configuration_disabled",
              "No decision candidate is promoted for this repository.",
            )
          }
          if (
            await dependencies.store.isCandidateRevoked?.(input.repositoryId, promotion.candidateId)
          ) {
            throw new DecisionModelError(
              409,
              "deletion_revoked",
              "Decision-model use is blocked by a runtime deletion.",
            )
          }
          return { configuration, promotion }
        }
        const { configuration, promotion } = await readEvaluationState()
        const candidate = await dependencies.store.getCandidate(
          input.repositoryId,
          promotion.candidateId,
        )
        if (!candidate?.consentGrantId) {
          throw new DecisionModelError(
            409,
            "learning_ineligible",
            "The promoted decision model has no recorded training consent.",
          )
        }
        const prepared = await dependencies.prepareBuildEvaluation({
          ...input,
          consentGrantId: candidate.consentGrantId,
        })
        signal.throwIfAborted()
        const current = await readEvaluationState()
        if (current.configuration.generation !== configuration.generation) {
          throw new DecisionModelError(
            409,
            "configuration_stale",
            "The repository decision-model settings changed.",
          )
        }
        if (
          current.promotion.candidateId !== promotion.candidateId ||
          current.promotion.runtimeGeneration !== promotion.runtimeGeneration
        ) {
          throw new DecisionModelError(
            409,
            "promotion_stale",
            "The promoted decision model changed during Build evaluation.",
          )
        }
        signal.throwIfAborted()
        const idempotencyKey = `evaluation:${createHash("sha256")
          .update(
            [
              input.buildId.toLowerCase(),
              promotion.runtimeGeneration,
              prepared.questionDigest,
              prepared.screenshotSetDigest,
            ].join("\0"),
          )
          .digest("hex")}`
        const result = await resolveDecisionRuntime(dependencies, input.repositoryId).evaluate({
          state: prepared.state,
          images: prepared.images,
          questions: prepared.questions,
          idempotencyKey,
          signal,
          dispatch: (send) =>
            prepared.withCurrentQuestions((verifyQuestions, assertEligible) =>
              dependencies.dispatchAuthorizedRuntimeRequest(
                authority,
                () => {
                  signal.throwIfAborted()
                  // The final authority check is asynchronous, so the publication lock can end or a
                  // learning can expire during it.
                  assertEligible()
                  return send()
                },
                // Recheck after waiting for the session and settings locks, before the final
                // authority check that immediately precedes the send.
                { unrevokedCandidateId: promotion.candidateId, verify: verifyQuestions },
              ),
            ),
        })
        if (
          result.candidateId !== promotion.runtimeCandidateId ||
          result.generation !== promotion.runtimeGeneration
        ) {
          throw new DecisionModelError(
            409,
            "promotion_stale",
            "The promoted decision model changed during Build evaluation.",
          )
        }
        const findings = result.evaluations.map((evaluation) => {
          return {
            learning: { id: evaluation.learningId },
            route: prepared.route,
            views: prepared.views,
            followsProbability: evaluation.followsProbability,
            breaksProbability: evaluation.breaksProbability,
            explanation:
              evaluation.breaksProbability > evaluation.followsProbability
                ? "Across the submitted captured views, the promoted decision model found the Build more likely to break the learning than follow it."
                : "Across the submitted captured views, the promoted decision model found the Build at least as likely to follow the learning as break it.",
          }
        })
        // Record a received result even if the requesting session has ended.
        const saved = await dependencies.store.saveBuildEvaluation({
          repositoryId: input.repositoryId,
          buildId: input.buildId,
          candidateId: promotion.candidateId,
          actorMembershipId: input.actorMembershipId,
          promotionGeneration: promotion.runtimeGeneration,
          questionDigest: prepared.questionDigest,
          screenshotSetDigest: prepared.screenshotSetDigest,
          runtimeEvaluationId: result.id,
          responseDigest: result.responseDigest,
          summary: { findings },
          usage: result.usage,
        })
        await dependencies.authorization.requireRepositoryAdministrator(authority)
        return {
          ...result,
          runtimeEvaluationId: result.id ?? null,
          id: saved.id,
        }
      })
    },
  )
}
