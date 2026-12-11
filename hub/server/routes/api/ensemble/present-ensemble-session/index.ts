import type { findEnsembleSession } from "../../../../repositories/ensemble-sessions/find-ensemble-session/index.ts"

type Session = NonNullable<Awaited<ReturnType<typeof findEnsembleSession>>>

/** Shapes a session for the client. Seat and enum values are sent in lowercase. */
export function presentEnsembleSession(session: Session) {
  return {
    id: session.id,
    title: session.title,
    brief: session.brief,
    briefDigest: session.briefDigest,
    acceptanceCriteria: session.acceptanceCriteria as string[],
    state: session.state.toLowerCase(),
    revision: session.revision,
    createdAt: session.createdAt.toISOString(),
    createdBy: presentPerson(session.createdBy),
    artifacts: session.artifacts.map((artifact) => ({
      id: artifact.id,
      parentIds: artifact.parentIds,
      kind: artifact.kind.toLowerCase(),
      seat: artifact.seat?.toLowerCase() ?? null,
      origin: artifact.origin.toLowerCase(),
      status: artifact.status.toLowerCase(),
      attempt: artifact.attempt,
      edits: artifact.edits,
      html: artifact.html,
      contentHash: artifact.contentHash,
      changeKinds: artifact.changeKinds,
      violations: artifact.violations,
      rationale: artifact.rationale,
      basisDigest: artifact.basisDigest,
      createdAt: artifact.createdAt.toISOString(),
    })),
    decisions: session.decisions.map((decision) => ({
      id: decision.id,
      artifactId: decision.artifactId,
      decision: decision.decision.toLowerCase(),
      contentHash: decision.contentHash,
      note: decision.note,
      actor: presentPerson(decision.actor),
      createdAt: decision.createdAt.toISOString(),
    })),
    events: session.events.map((event) => ({
      id: event.id,
      sequence: event.sequence,
      type: event.type,
      seat: event.seat?.toLowerCase() ?? null,
      artifactId: event.artifactId,
      detail: event.detail,
      createdAt: event.createdAt.toISOString(),
    })),
  }
}

function presentPerson(user: {
  id: string
  profile: { login: string; name: string | null } | null
}) {
  return { id: user.id, login: user.profile?.login ?? null, name: user.profile?.name ?? null }
}
