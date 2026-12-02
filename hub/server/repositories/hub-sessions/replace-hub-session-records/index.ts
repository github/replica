import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Records `sessionId` as the replacement for the sessions with `previousDigests`, then ends
 * those sessions and any other session that earlier replaced them. Returns the sessions it ended.
 */
export async function replaceHubSessionRecords(
  database: Pick<Prisma.TransactionClient, "hubSession" | "hubSessionReplacement">,
  input: { previousDigests: string[]; sessionId: string },
) {
  const previousSessions = await database.hubSession.findMany({
    where: { digest: { in: input.previousDigests }, id: { not: input.sessionId } },
    select: { id: true },
  })
  const previousIds = previousSessions.map((session) => session.id)
  const earlierReplacements = await database.hubSessionReplacement.findMany({
    where: { previousSessionId: { in: previousIds }, sessionId: { not: input.sessionId } },
    select: { sessionId: true },
  })
  const ending = await database.hubSession.findMany({
    where: {
      id: { in: [...previousIds, ...earlierReplacements.map(({ sessionId }) => sessionId)] },
      endedAt: null,
    },
    select: { id: true, membershipId: true },
  })
  await database.hubSession.updateMany({
    where: { id: { in: ending.map((session) => session.id) } },
    data: { endedAt: new Date() },
  })
  await database.hubSessionReplacement.createMany({
    data: previousIds.map((previousSessionId) => ({
      previousSessionId,
      sessionId: input.sessionId,
    })),
    skipDuplicates: true,
  })
  return ending
}
