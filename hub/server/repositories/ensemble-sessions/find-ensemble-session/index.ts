import type { Prisma } from "../../../generated/prisma/client.ts"

/** Reads one session with its complete artifact graph, decisions, and event history. */
export function findEnsembleSession(
  database: Pick<Prisma.TransactionClient, "ensembleSession">,
  repositoryId: string,
  sessionId: string,
) {
  return database.ensembleSession.findFirst({
    where: { id: sessionId, repositoryId },
    include: {
      createdBy: { select: { id: true, profile: { select: { login: true, name: true } } } },
      // Seats in one round can share a timestamp; kind, seat, and attempt keep the order stable.
      artifacts: {
        orderBy: [{ createdAt: "asc" }, { kind: "asc" }, { seat: "asc" }, { attempt: "asc" }],
      },
      decisions: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          actor: { select: { id: true, profile: { select: { login: true, name: true } } } },
        },
      },
      events: { orderBy: { sequence: "asc" } },
    },
  })
}
