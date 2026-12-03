import { Prisma } from "../../generated/prisma/client.ts"

/** Raw SQL counterpart of `effectiveAdministratorFilter` for the given membership ID column. */
export function effectiveAdministratorExists(membershipId: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT 1
    FROM "membership_assignments" assignment
    LEFT JOIN "authentication_provider_revisions" assignment_revision
      ON assignment_revision."id" = assignment."provider_revision_id"
    LEFT JOIN "authentication_providers" assignment_provider
      ON assignment_provider."id" = assignment_revision."provider_id"
    WHERE assignment."membership_id" = ${membershipId}
      AND assignment."lifecycle" = 'ACTIVE'
      AND assignment."role" = 'ADMINISTRATOR'
      AND (
        assignment."source" IN ('BOOTSTRAP', 'HUB_ADMINISTRATOR')
        OR (
          assignment."source" = 'AUTHENTICATION_PROVIDER'
          AND assignment_provider."enabled" = true
          AND assignment_provider."selected_revision_id" = assignment."provider_revision_id"
        )
      )
  )`
}
