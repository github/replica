import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Ends the sessions a sign-in replaces and returns them. The session with `previousDigest`
 * joins `sessionId` to its replacement family, and every other session in that family ends too.
 * Sessions with `unchainedDigests` end without joining a family.
 */
export async function replaceHubSessionRecords(
  database: Pick<Prisma.TransactionClient, "hubSession" | "hubSessionReplacement">,
  input: { previousDigest: string | null; sessionId: string; unchainedDigests: string[] },
) {
  const presented = await database.hubSession.findMany({
    where: {
      digest: {
        in: [...input.unchainedDigests, ...(input.previousDigest ? [input.previousDigest] : [])],
      },
      id: { not: input.sessionId },
    },
    select: { digest: true, id: true },
  })
  const previousId = presented.find((session) => session.digest === input.previousDigest)?.id
  const familyIds: string[] = []
  let rootSessionId = previousId
  if (previousId) {
    const membership = await database.hubSessionReplacement.findFirst({
      where: { OR: [{ previousSessionId: previousId }, { sessionId: previousId }] },
      select: { rootSessionId: true },
    })
    rootSessionId = membership?.rootSessionId ?? previousId
    const family = await database.hubSessionReplacement.findMany({
      where: { rootSessionId },
      select: { previousSessionId: true, sessionId: true },
    })
    familyIds.push(rootSessionId, ...family.map(({ sessionId }) => sessionId))
  }
  const ending = await database.hubSession.findMany({
    where: {
      id: { in: [...presented.map((session) => session.id), ...familyIds], not: input.sessionId },
      endedAt: null,
    },
    select: { id: true, membershipId: true },
  })
  await database.hubSession.updateMany({
    where: { id: { in: ending.map((session) => session.id) } },
    data: { endedAt: new Date() },
  })
  if (previousId && rootSessionId) {
    await database.hubSessionReplacement.createMany({
      data: [{ previousSessionId: previousId, rootSessionId, sessionId: input.sessionId }],
      skipDuplicates: true,
    })
  }
  return ending
}
