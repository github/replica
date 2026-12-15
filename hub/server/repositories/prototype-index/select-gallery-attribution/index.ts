import { Prisma } from "../../../generated/prisma/client.ts"
import { branchExclusionProposalBranchPrefix } from "../../../utils/is-hub-generated-branch/index.ts"
import { selectGalleryBuild } from "../select-gallery-build/index.ts"

/** Resolves the user filter for eligible gallery cards without assigning prototype ownership. */
export function selectGalleryAttribution(repository: { id: string; defaultBranch: string }) {
  return Prisma.sql`
    SELECT prototype.id, prototype.name, prototype.description, prototype.branch_name,
      prototype.registered_at, prototype.author_id AS owner_id,
      COALESCE(prototype.author_id, identity.user_id) AS user_id,
      CASE WHEN author_build.author_provider = 'github' THEN author_build.author_login END AS build_login
    FROM prototypes AS prototype
    LEFT JOIN LATERAL (${selectGalleryBuild()}) AS author_build ON prototype.author_id IS NULL
    LEFT JOIN external_identities AS identity
      ON author_build.author_provider = 'github'
      AND (identity.provider, identity.issuer, identity.subject) =
        (author_build.author_provider, author_build.author_issuer, author_build.author_provider_user_id)
    WHERE prototype.repository_id = ${repository.id}::uuid
      AND prototype.registered_at IS NOT NULL
      AND prototype.branch_deleted_at IS NULL
      AND NOT prototype.replica
      AND prototype.branch_name NOT IN (${repository.defaultBranch}, 'replica/install-workflow')
      AND prototype.branch_name NOT LIKE ${`${branchExclusionProposalBranchPrefix}%`}
  `
}
