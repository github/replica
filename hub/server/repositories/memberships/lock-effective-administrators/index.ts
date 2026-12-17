import { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorExists } from "../../../utils/effective-administrator-exists/index.ts"

export async function lockEffectiveAdministrators(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
) {
  return database.$queryRaw<Array<{ membershipId: string }>>`
    SELECT membership."id" AS "membershipId"
    FROM "memberships" membership
    WHERE membership."lifecycle" = 'ACTIVE'
      AND ${effectiveAdministratorExists(Prisma.raw('membership."id"'))}
    ORDER BY membership."id"
    FOR UPDATE
  `
}
