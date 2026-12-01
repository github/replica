import type { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorFilter } from "../../../utils/effective-administrator-filter/index.ts"

export async function isEffectiveAdministrator(
  database: Pick<Prisma.TransactionClient, "membership">,
  membershipId: string,
) {
  const membership = await database.membership.findFirst({
    where: { id: membershipId, ...effectiveAdministratorFilter },
    select: { id: true },
  })
  return membership !== null
}
