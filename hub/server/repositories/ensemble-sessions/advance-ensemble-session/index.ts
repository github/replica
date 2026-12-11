import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Moves a session to its next revision only if nobody else changed it first.
 * Returns false when the expected revision or state no longer matches.
 */
export async function advanceEnsembleSession(
  database: Pick<Prisma.TransactionClient, "ensembleSession">,
  input: {
    id: string
    revision: number
    fromState: "REVIEWING"
    toState: "REVIEWING" | "APPROVED"
  },
) {
  const result = await database.ensembleSession.updateMany({
    where: { id: input.id, revision: input.revision, state: input.fromState },
    data: { revision: { increment: 1 }, state: input.toState },
  })
  return result.count === 1
}
