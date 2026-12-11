import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { setEnsembleArtifactStatus } from "../../../repositories/ensemble-artifacts/set-ensemble-artifact-status/index.ts"
import { createEnsembleDecision } from "../../../repositories/ensemble-decisions/create-ensemble-decision/index.ts"
import { appendEnsembleEvents } from "../../../repositories/ensemble-events/append-ensemble-events/index.ts"
import { advanceEnsembleSession } from "../../../repositories/ensemble-sessions/advance-ensemble-session/index.ts"
import { findEnsembleSession } from "../../../repositories/ensemble-sessions/find-ensemble-session/index.ts"
import { EnsembleError } from "../errors.ts"
import type { EnsembleHumanActor } from "../human-actor-types.ts"
import { readAcceptedBasis } from "../read-accepted-basis/index.ts"
import { requireHumanActor } from "../require-human-actor/index.ts"

/**
 * Promotes one merged version. The approval binds to the version's content hash and to the
 * accepted proposals it was built from; if either changed since the person reviewed it, the
 * approval is stale and refused. Approving closes the session.
 */
export async function approveEnsembleVersion(input: {
  database: Pick<PrismaClient, "$transaction">
  actor: EnsembleHumanActor
  repositoryId: string
  sessionId: string
  artifactId: string
  contentHash: string
  note?: string
}) {
  const actor = requireHumanActor(input.actor)
  return input.database.$transaction(async (transaction) => {
    const session = await findEnsembleSession(transaction, input.repositoryId, input.sessionId)
    if (!session) throw new EnsembleError("session_not_found", "Ensemble session not found.")
    if (session.state !== "REVIEWING") {
      throw new EnsembleError("session_closed", "This session is already closed.")
    }
    const version = session.artifacts.find(
      (artifact) => artifact.id === input.artifactId && artifact.kind === "VERSION",
    )
    if (!version) throw new EnsembleError("artifact_not_found", "Version not found.")
    if (version.contentHash !== input.contentHash) {
      throw new EnsembleError("stale_content", "The version changed after you reviewed it.")
    }
    if (readAcceptedBasis(session.artifacts).digest !== version.basisDigest) {
      throw new EnsembleError(
        "stale_basis",
        "Decisions changed after this version was merged. Merge a new version first.",
      )
    }

    const approved = await setEnsembleArtifactStatus(transaction, {
      id: version.id,
      from: ["ADMITTED"],
      to: "APPROVED",
    })
    const closed = await advanceEnsembleSession(transaction, {
      id: session.id,
      revision: session.revision,
      fromState: "REVIEWING",
      toState: "APPROVED",
    })
    if (!approved || !closed) {
      throw new EnsembleError("concurrent_change", "Someone else changed this session. Reload it.")
    }
    const decision = await createEnsembleDecision(transaction, {
      sessionId: session.id,
      artifactId: version.id,
      actorId: actor.userId,
      decision: "APPROVE",
      contentHash: version.contentHash,
      note: input.note?.trim() || null,
    })
    await appendEnsembleEvents(transaction, session.id, [
      {
        type: "version.approved",
        artifactId: version.id,
        actorId: actor.userId,
        detail: { contentHash: version.contentHash, basisDigest: version.basisDigest },
      },
    ])
    return { decisionId: decision.id }
  })
}
