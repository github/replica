import { z } from "zod"

const grants = z.array(
  z.object({
    grant: z.object({
      sources: z.array(z.string()),
      evidenceFrom: z.string().optional(),
      evidenceUntil: z.string().optional(),
    }),
    activePurposes: z.array(z.string()),
  }),
)

/** A commit has no known session time, so a time-limited chat grant cannot cover it. */
export function allowsSessionEvaluation(value: unknown) {
  return grants
    .parse(value)
    .some(
      ({ grant, activePurposes }) =>
        grant.sources.includes("agent_session") &&
        activePurposes.includes("evaluation") &&
        !grant.evidenceFrom &&
        !grant.evidenceUntil,
    )
}
