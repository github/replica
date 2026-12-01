import type { LearningEvidenceReference } from "../review-comment-learning-source/types.ts"
import type { LearningEvidence } from "../types.ts"

/** Counts distinct sessions without exposing session IDs or treating each note as a chat. */
export function summarizeLearningEvidence(
  references: LearningEvidenceReference[],
  resolved: LearningEvidence[][],
  solo: boolean,
) {
  const sessions = new Set<string>()
  let unavailable = 0
  for (const [index, reference] of references.entries()) {
    if (solo && reference.source.kind === "agent_session" && reference.source.sessionId) {
      sessions.add(reference.source.sessionId)
    } else if (!resolved[index]?.length) {
      unavailable++
    }
  }
  return { sessions: sessions.size, unavailable }
}
