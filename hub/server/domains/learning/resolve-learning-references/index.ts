import { z } from "zod"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import type {
  LearningEvidenceReference,
  LearningObservationEvent,
  ReviewCommentLearningSource,
} from "../review-comment-learning-source/types.ts"

export const referenceSchema = z
  .object({
    episodeId: z.string().min(1),
    eventIds: z.array(z.string().min(1)),
    source: z
      .object({
        kind: z.string().optional(),
        sessionId: z.string().min(1).optional(),
        hubOrigin: z.string().optional(),
        repositoryId: z.string().optional(),
        prototypeId: z.string().optional(),
        threadId: z.number().int().positive().optional(),
        commentId: z.number().int().positive().optional(),
      })
      .loose(),
  })
  .loose()

const observationsSchema = z.object({
  events: z.array(
    z.object({
      id: z.string().min(1),
      episodeId: z.string().min(1),
      at: z.string().min(1),
      payload: z.object({
        commentId: z.number().int().positive().optional(),
        body: z.string().nullable().optional(),
      }),
    }),
  ),
})
const eventBatchSize = 100

/**
 * Resolves supporting and opposing references against the same review snapshot.
 * Each keeps its place even when Hub cannot display any of its observations.
 */
export async function resolveLearningReferences(
  references: LearningEvidenceReference[],
  input: {
    repositoryId: string
    evidenceSource?: Pick<ReviewCommentLearningSource, "resolveEvidence">
    commonArguments: string[]
    commandOptions: { cliPath: string; nodePath: string; learningDatabaseUrl?: string }
  },
) {
  // Session references carry their provenance already. Never read private chat
  // payloads just to count the sessions named by a learning.
  const eventIds = [
    ...new Set(
      references.flatMap((reference) =>
        reference.source.kind === "agent_session" ? [] : reference.eventIds,
      ),
    ),
  ]
  if (!input.evidenceSource || eventIds.length === 0) return references.map(() => [])
  const events: LearningObservationEvent[] = []
  for (let offset = 0; offset < eventIds.length; offset += eventBatchSize) {
    const batch = eventIds.slice(offset, offset + eventBatchSize)
    const observations = observationsSchema.parse(
      await runLearningCommand(
        [
          "observations",
          "--purpose",
          "review",
          ...batch.map((eventId) => `--event=${eventId}`),
          ...input.commonArguments,
        ],
        input.commandOptions,
      ),
    )
    for (const { id, episodeId, at, payload } of observations.events) {
      if (payload.commentId !== undefined)
        events.push({
          id,
          episodeId,
          at,
          payload: { commentId: payload.commentId, body: payload.body ?? null },
        })
    }
  }
  const resolved = await input.evidenceSource.resolveEvidence({
    repositoryId: input.repositoryId,
    references,
    events,
  })
  const byIndex = new Map(resolved.map((entry) => [entry.referenceIndex, entry.evidence]))
  return references.map((_, index) => byIndex.get(index) ?? [])
}
