import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { setEnsembleArtifactStatus } from "../../../repositories/ensemble-artifacts/set-ensemble-artifact-status/index.ts"
import { createEnsembleDecision } from "../../../repositories/ensemble-decisions/create-ensemble-decision/index.ts"
import { appendEnsembleEvents } from "../../../repositories/ensemble-events/append-ensemble-events/index.ts"
import { advanceEnsembleSession } from "../../../repositories/ensemble-sessions/advance-ensemble-session/index.ts"
import { findEnsembleSession } from "../../../repositories/ensemble-sessions/find-ensemble-session/index.ts"
import { EnsembleError } from "../errors.ts"
import type { EnsembleHumanActor } from "../human-actor-types.ts"
import { requireHumanActor } from "../require-human-actor/index.ts"

/**
 * Records a person's accept or reject decision on one admitted proposal.
 *
 * The decision names the content hash the person reviewed; if the proposal is not that exact
 * content, the decision is refused. A person may change their mind until a version is approved.
 */
export async function decideEnsembleProposal(input: {
  database: Pick<PrismaClient, "$transaction">
  actor: EnsembleHumanActor
  repositoryId: string
  sessionId: string
  artifactId: string
  decision: "ACCEPT" | "REJECT"
  contentHash: string
  note?: string
}) {
  const actor = requireHumanActor(input.actor)
  return input.database.$transaction(async (transaction) => {
    const session = await findEnsembleSession(transaction, input.repositoryId, input.sessionId)
    if (!session) throw new EnsembleError("session_not_found", "Ensemble session not found.")
    if (session.state !== "REVIEWING") {
      throw new EnsembleError("session_closed", "This session no longer accepts decisions.")
    }
    const artifact = session.artifacts.find(
      (candidate) => candidate.id === input.artifactId && candidate.kind === "PROPOSAL",
    )
    if (!artifact) throw new EnsembleError("artifact_not_found", "Proposal not found.")
    if (artifact.status === "REJECTED") {
      throw new EnsembleError(
        "invalid_decision",
        "Policy rejected this proposal; it cannot be accepted.",
      )
    }
    if (artifact.contentHash !== input.contentHash) {
      throw new EnsembleError("stale_content", "The proposal changed after you reviewed it.")
    }

    const to = input.decision === "ACCEPT" ? "ACCEPTED" : "DECLINED"
    const changed = await setEnsembleArtifactStatus(transaction, {
      id: artifact.id,
      from: ["ADMITTED", "ACCEPTED", "DECLINED"],
      to,
    })
    const advanced = await advanceEnsembleSession(transaction, {
      id: session.id,
      revision: session.revision,
      fromState: "REVIEWING",
      toState: "REVIEWING",
    })
    if (!changed || !advanced) {
      throw new EnsembleError("concurrent_change", "Someone else changed this session. Reload it.")
    }
    const decision = await createEnsembleDecision(transaction, {
      sessionId: session.id,
      artifactId: artifact.id,
      actorId: actor.userId,
      decision: input.decision,
      contentHash: artifact.contentHash,
      note: input.note?.trim() || null,
    })
    await appendEnsembleEvents(transaction, session.id, [
      {
        type: "decision.recorded",
        seat: artifact.seat,
        artifactId: artifact.id,
        actorId: actor.userId,
        detail: { decision: input.decision, contentHash: artifact.contentHash },
      },
    ])
    return { decisionId: decision.id, status: to }
  })
}
