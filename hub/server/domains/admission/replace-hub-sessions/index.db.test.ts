import { createHash, randomUUID } from "node:crypto"
import { expect, it } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { replaceHubSessions } from "."

async function createSessions(...names: string[]) {
  const userId = randomUUID()
  const membershipId = randomUUID()
  await prisma.user.create({ data: { id: userId } })
  await prisma.membership.create({ data: { id: membershipId, userId } })
  const sessions = names.map((name) => ({
    id: randomUUID(),
    digest: createHash("sha256").update(`${membershipId}-${name}`).digest("hex"),
  }))
  await prisma.hubSession.createMany({
    data: sessions.map((session) => ({
      ...session,
      membershipId,
      revocationRevision: 0,
      expiresAt: new Date(Date.now() + 60_000),
    })),
  })
  return sessions
}

function replace(
  previous: { digest: string } | null,
  session: { id: string },
  unchained: { digest: string }[] = [],
) {
  return replaceHubSessions(
    {
      previousDigest: previous?.digest ?? null,
      sessionId: session.id,
      unchainedDigests: unchained.map(({ digest }) => digest),
    },
    { createId: randomUUID, database: prisma },
  )
}

async function liveIds(sessions: { id: string }[]) {
  const live = await prisma.hubSession.findMany({
    where: { id: { in: sessions.map(({ id }) => id) }, endedAt: null },
    select: { id: true },
  })
  return live.map(({ id }) => id).sort()
}

it("keeps one live session when two sign-ins replace the same browser session", async () => {
  const [previous, first, second] = await createSessions("previous", "first", "second")

  await Promise.all([replace(previous!, first!), replace(previous!, second!)])

  const live = await liveIds([previous!, first!, second!])
  expect(live).toHaveLength(1)
  expect(live[0]).not.toBe(previous!.id)
  expect(
    await prisma.securityAudit.count({
      where: { targetId: { in: [previous!.id, first!.id, second!.id] } },
    }),
  ).toBe(2)
})

it("ends a later replacement when a delayed sign-in presents an earlier session", async () => {
  const [first, second, third, delayed] = await createSessions("s0", "s1", "s2", "delayed")
  await replace(first!, second!)
  await replace(second!, third!)

  await replace(first!, delayed!)

  expect(await liveIds([first!, second!, third!, delayed!])).toEqual([delayed!.id])
})

it("ends a live sibling when the browser signs in with an ended sibling", async () => {
  const [previous, ended, sibling, next] = await createSessions("s0", "s1", "s2", "next")
  await replace(previous!, ended!)
  await replace(previous!, sibling!)

  await replace(ended!, next!)

  expect(await liveIds([previous!, ended!, sibling!, next!])).toEqual([next!.id])
})

it("does not link sessions through a cookie another host could set", async () => {
  const [planted] = await createSessions("planted")
  const [victim] = await createSessions("victim")
  const [attacker] = await createSessions("attacker")
  await replace(null, victim!, [planted!])

  await replace(planted!, attacker!)

  expect(await liveIds([planted!, victim!, attacker!])).toEqual([victim!.id, attacker!.id].sort())
})
