import { Prisma } from "../../../generated/prisma/client.ts"
import { effectiveAdministratorExists } from "../../../utils/effective-administrator-exists/index.ts"

export async function findAdministratorHubSession(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  digest: string,
) {
  const rows = await database.$queryRaw<
    Array<{
      externalIdentityId: string
      id: string
      membershipId: string
      providerKey: string
      providerRevisionId: string
    }>
  >`
    SELECT
      session."id",
      session."membership_id" AS "membershipId",
      session."external_identity_id" AS "externalIdentityId",
      session."provider_revision_id" AS "providerRevisionId",
      provider."key" AS "providerKey"
    FROM "hub_sessions" session
    JOIN "memberships" membership ON membership."id" = session."membership_id"
    JOIN "authentication_provider_revisions" revision
      ON revision."id" = session."provider_revision_id"
    JOIN "authentication_providers" provider ON provider."id" = revision."provider_id"
    JOIN "session_revocation_states" revocation ON revocation."key" = 'global'
    WHERE session."digest" = ${digest}
      AND session."ended_at" IS NULL
      AND session."expires_at" > clock_timestamp()
      AND session."revocation_revision" = revocation."revision"
      AND membership."lifecycle" = 'ACTIVE'
      AND provider."enabled" = true
      AND provider."selected_revision_id" = revision."id"
      AND ${effectiveAdministratorExists(Prisma.raw('membership."id"'))}
  `
  return rows[0] ?? null
}
