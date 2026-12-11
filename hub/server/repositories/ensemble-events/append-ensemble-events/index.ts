import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Appends events after the session's last sequence number. The unique (session, sequence) index
 * rejects a concurrent append instead of interleaving it.
 */
export async function appendEnsembleEvents(
  database: Pick<Prisma.TransactionClient, "ensembleEvent">,
  sessionId: string,
  events: Omit<Prisma.EnsembleEventCreateManyInput, "sessionId" | "sequence">[],
) {
  const last = await database.ensembleEvent.aggregate({
    where: { sessionId },
    _max: { sequence: true },
  })
  const start = (last._max.sequence ?? 0) + 1
  await database.ensembleEvent.createMany({
    data: events.map((event, index) => ({ ...event, sessionId, sequence: start + index })),
  })
}
