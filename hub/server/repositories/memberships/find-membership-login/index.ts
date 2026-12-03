import type { Prisma } from "../../../generated/prisma/client.ts"

export async function findMembershipLogin(
  database: Pick<Prisma.TransactionClient, "membership">,
  membershipId: string,
) {
  const membership = await database.membership.findUnique({
    where: { id: membershipId },
    select: { user: { select: { profile: { select: { login: true } } } } },
  })
  return membership?.user.profile?.login ?? null
}
