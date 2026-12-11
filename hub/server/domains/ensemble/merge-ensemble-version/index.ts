import { randomUUID } from "node:crypto"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { createEnsembleArtifact } from "../../../repositories/ensemble-artifacts/create-ensemble-artifact/index.ts"
import { appendEnsembleEvents } from "../../../repositories/ensemble-events/append-ensemble-events/index.ts"
import { advanceEnsembleSession } from "../../../repositories/ensemble-sessions/advance-ensemble-session/index.ts"
import { findEnsembleSession } from "../../../repositories/ensemble-sessions/find-ensemble-session/index.ts"
import type { EnsembleDocumentEdit, EnsembleSeatId } from "../types.ts"
import { EnsembleError } from "../errors.ts"
import { hashEnsembleContent } from "../hash-ensemble-content/index.ts"
import type { EnsembleHumanActor } from "../human-actor-types.ts"
import { readAcceptedBasis } from "../read-accepted-basis/index.ts"
import { requireHumanActor } from "../require-human-actor/index.ts"
import { validateSeatProposal } from "../validate-seat-proposal/index.ts"

/**
 * Builds one candidate version from the baseline and every accepted proposal.
 *
 * Proposals are applied in the order they were made, and each is validated again against the
 * document as it stands at that point, so a merge can never smuggle in a change its seat could
 * not make on its own. Proposals that no longer apply are reported as a conflict.
 */
export async function mergeEnsembleVersion(input: {
  database: Pick<PrismaClient, "$transaction">
  actor: EnsembleHumanActor
  repositoryId: string
  sessionId: string
}) {
  const actor = requireHumanActor(input.actor)
  return input.database.$transaction(async (transaction) => {
    const session = await findEnsembleSession(transaction, input.repositoryId, input.sessionId)
    if (!session) throw new EnsembleError("session_not_found", "Ensemble session not found.")
    if (session.state !== "REVIEWING") {
      throw new EnsembleError("session_closed", "This session is closed.")
    }
    const baseline = session.artifacts.find((artifact) => artifact.kind === "BASELINE")
    if (!baseline) throw new EnsembleError("artifact_not_found", "This session has no baseline.")

    const { accepted, digest } = readAcceptedBasis(session.artifacts)
    if (accepted.length === 0) {
      throw new EnsembleError("nothing_accepted", "Accept at least one proposal first.")
    }

    let html = baseline.html
    const changeKinds = new Set<string>()
    for (const proposal of accepted) {
      const validation = validateSeatProposal({
        seat: proposal.seat!.toLowerCase() as EnsembleSeatId,
        baselineHtml: html,
        edits: proposal.edits as unknown as EnsembleDocumentEdit[],
      })
      if (!validation.admitted) {
        throw new EnsembleError(
          "merge_conflict",
          `${proposal.seat} proposal no longer applies after the other accepted changes: ${validation.violations
            .map((violation) => violation.message)
            .join(" ")}`,
        )
      }
      html = validation.html
      validation.changeKinds.forEach((kind) => changeKinds.add(kind))
    }

    const advanced = await advanceEnsembleSession(transaction, {
      id: session.id,
      revision: session.revision,
      fromState: "REVIEWING",
      toState: "REVIEWING",
    })
    if (!advanced) {
      throw new EnsembleError("concurrent_change", "Someone else changed this session. Reload it.")
    }
    const id = randomUUID()
    const contentHash = hashEnsembleContent(html)
    await createEnsembleArtifact(transaction, {
      id,
      sessionId: session.id,
      parentIds: [baseline.id, ...accepted.map((proposal) => proposal.id)],
      kind: "VERSION",
      seat: null,
      origin: "MERGE",
      status: "ADMITTED",
      edits: [],
      html,
      contentHash,
      changeKinds: [...changeKinds],
      violations: [],
      rationale: `Baseline with ${accepted.length} accepted proposal${accepted.length === 1 ? "" : "s"}.`,
      basisDigest: digest,
    })
    await appendEnsembleEvents(transaction, session.id, [
      {
        type: "version.merged",
        artifactId: id,
        actorId: actor.userId,
        detail: { contentHash, basisDigest: digest, proposals: accepted.map((p) => p.id) },
      },
    ])
    return { artifactId: id, contentHash }
  })
}
