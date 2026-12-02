import { randomUUID } from "node:crypto"

import { DecisionModelError } from "../errors.ts"
import type { DecisionModelDependencies } from "../types.ts"
import { resolveDecisionRuntime } from "../resolve-decision-runtime/index.ts"

export async function promoteDecisionCandidate(
  input: {
    repositoryId: string
    candidateId: string
    actorMembershipId: string
    actorLogin: string
    expectedGeneration: number
  },
  dependencies: DecisionModelDependencies,
) {
  await dependencies.authorization.requireRepositoryAdministrator({
    membershipId: input.actorMembershipId,
    repositoryId: input.repositoryId,
  })
  // The budget lock keeps the promoted model fixed while a Build evaluation runs.
  return dependencies.withControlLock((controlSignal) =>
    dependencies.withRepositoryBudgetLock(input.repositoryId, async (budgetSignal) => {
      const signal = AbortSignal.any([controlSignal, budgetSignal])
      const runtime = resolveDecisionRuntime(dependencies, input.repositoryId)
      const candidate = await dependencies.store.getCandidate(input.repositoryId, input.candidateId)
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
      if (await dependencies.store.isCandidateRevoked?.(input.repositoryId, candidate.id)) {
        throw new DecisionModelError(
          409,
          "deletion_revoked",
          "Decision-model use is blocked by a runtime deletion.",
        )
      }
      const current = await dependencies.store.getPromotion(input.repositoryId)
      if ((current?.runtimeGeneration ?? 0) !== input.expectedGeneration) {
        throw new DecisionModelError(
          409,
          "promotion_stale",
          "The promoted decision model changed. Refresh and try again.",
        )
      }
      const remote = await runtime.getPromotion(signal)
      let promotion = remote
      if (remote.generation === input.expectedGeneration) {
        signal.throwIfAborted()
        promotion = await runtime.promote({
          candidateId: candidate.runtimeCandidateId,
          promotedBy: input.actorLogin,
          expectedGeneration: input.expectedGeneration,
          idempotencyKey: randomUUID(),
          signal,
          dispatch: (send) =>
            dependencies.dispatchAuthorizedRuntimeRequest(
              { membershipId: input.actorMembershipId, repositoryId: input.repositoryId },
              () => {
                signal.throwIfAborted()
                return send()
              },
              { unrevokedCandidateId: candidate.id },
            ),
        })
      } else if (
        remote.generation !== input.expectedGeneration + 1 ||
        remote.candidateId !== candidate.runtimeCandidateId
      ) {
        throw new DecisionModelError(
          409,
          "promotion_stale",
          "The decision runtime promotion changed. Refresh and try again.",
        )
      }
      if (
        promotion.generation !== input.expectedGeneration + 1 ||
        promotion.candidateId !== candidate.runtimeCandidateId
      ) {
        throw new DecisionModelError(
          409,
          "promotion_stale",
          "The decision runtime returned an unexpected promotion generation.",
        )
      }
      signal.throwIfAborted()
      if (promotion === remote) {
        // No dispatch happened in this request, so the success audit needs live authority.
        await dependencies.authorization.requireRepositoryAdministrator({
          membershipId: input.actorMembershipId,
          repositoryId: input.repositoryId,
        })
      }
      const saved = await dependencies.store.savePromotion({
        repositoryId: input.repositoryId,
        candidateId: candidate.id,
        previousCandidateId: current?.candidateId ?? null,
        promotedByMembershipId: input.actorMembershipId,
        runtimeGeneration: promotion.generation,
        operation: "PROMOTE",
      })
      await dependencies.authorization.requireRepositoryAdministrator({
        membershipId: input.actorMembershipId,
        repositoryId: input.repositoryId,
      })
      return saved
    }),
  )
}
