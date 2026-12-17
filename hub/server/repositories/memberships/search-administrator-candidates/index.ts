import { z } from "zod"

import { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorExists } from "../../../utils/effective-administrator-exists/index.ts"

const inputSchema = z
  .object({
    limit: z.number().int().min(1).max(50).default(20),
    query: z.string().trim().min(1).max(100),
  })
  .strict()

export async function searchAdministratorCandidates(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  input: z.input<typeof inputSchema>,
) {
  const parsed = inputSchema.parse(input)
  return database.$queryRaw<
    Array<{
      login: string
      membershipId: string
      name: string | null
      provider: string
    }>
  >`
    SELECT
      membership."id" AS "membershipId",
      profile."provider",
      profile."login",
      profile."name"
    FROM "memberships" membership
    JOIN "user_profiles" profile ON profile."user_id" = membership."user_id"
    WHERE membership."lifecycle" = 'ACTIVE'
      AND (
        strpos(lower(profile."login"), lower(${parsed.query})) > 0
        OR strpos(lower(profile."name"), lower(${parsed.query})) > 0
      )
      AND NOT ${effectiveAdministratorExists(Prisma.raw('membership."id"'))}
    ORDER BY lower(profile."login"), membership."id"
    LIMIT ${parsed.limit}
  `
}
