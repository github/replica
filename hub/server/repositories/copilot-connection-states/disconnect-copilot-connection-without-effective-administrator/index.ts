import { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorExists } from "../../../utils/effective-administrator-exists/index.ts"

// Prisma cannot atomically delete, return the connection, and advance its generation.
export async function disconnectCopilotConnectionWithoutEffectiveAdministrator(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
): Promise<{
  connectionId: string
  credentialProvider: string
  membershipId: string
} | null> {
  const rows = await database.$queryRaw<
    Array<{
      connectionId: string
      credentialProvider: string
      membershipId: string
    }>
  >`
    WITH disconnected AS (
      DELETE FROM "copilot_connections" connection
      WHERE connection."key" = 'global'
        AND NOT ${effectiveAdministratorExists(Prisma.raw('connection."connected_by_membership_id"'))}
      RETURNING
        connection."id",
        connection."connected_by_membership_id",
        connection."credential_provider"
    ),
    advanced AS (
      UPDATE "copilot_connection_states"
      SET "generation" = "generation" + 1, "updated_at" = clock_timestamp()
      WHERE "key" = 'global' AND EXISTS (SELECT 1 FROM disconnected)
    )
    SELECT
      disconnected."id" AS "connectionId",
      disconnected."connected_by_membership_id" AS "membershipId",
      disconnected."credential_provider" AS "credentialProvider"
    FROM disconnected
  `
  return rows[0] ?? null
}
