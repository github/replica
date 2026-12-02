import { createHash, randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { replaceHubSessions } from "."

it("keeps one live session when two sign-ins replace the same browser session", async () => {
  const userId = randomUUID()
  const membershipId = randomUUID()
  await prisma.user.create({ data: { id: userId } })
  await prisma.membership.create({ data: { id: membershipId, userId } })
  const [previous, first, second] = ["previous", "first", "second"].map((name) => ({
    id: randomUUID(),
    digest: createHash("sha256").update(`${membershipId}-${name}`).digest("hex"),
  }))
  await prisma.hubSession.createMany({
    data: [previous!, first!, second!].map((session) => ({
      ...session,
      membershipId,
      revocationRevision: 0,
      expiresAt: new Date(Date.now() + 60_000),
    })),
  })

  await Promise.all(
    [first!, second!].map((session) =>
      replaceHubSessions(
        { previousDigests: [previous!.digest], sessionId: session.id },
        { createId: randomUUID, database: prisma },
      ),
    ),
  )

  const sessions = await prisma.hubSession.findMany({
    where: { membershipId },
    select: { id: true, endedAt: true },
  })
  const live = sessions.filter((session) => !session.endedAt)
  expect(live).toHaveLength(1)
  expect(live[0]!.id).not.toBe(previous!.id)
  expect(
    await prisma.securityAudit.count({
      where: { targetId: { in: [previous!.id, first!.id, second!.id] } },
    }),
  ).toBe(2)
})
