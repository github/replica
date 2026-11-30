import { Prisma } from "../../../generated/prisma/client.ts"

/** Selects the Build shown on a gallery card for the surrounding prototype row. */
export function selectGalleryBuild() {
  return Prisma.sql`
    SELECT builds.number, builds.state, builds.author_provider, builds.author_issuer,
      builds.author_provider_user_id, builds.author_login
    FROM builds
    WHERE builds.prototype_id = prototype.id
      AND (prototype.current_build_id IS NULL OR builds.id = prototype.current_build_id)
    ORDER BY COALESCE(builds.workflow_created_at, builds.created_at) DESC, builds.number DESC
    LIMIT 1
  `
}
