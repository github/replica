import { Prisma, type PrismaClient } from "../../../generated/prisma/client.ts"
import { containsText } from "../contains-text/index.ts"
import { selectGalleryAttribution } from "../select-gallery-attribution/index.ts"
import { type RepositoryScope, visibleRepositoryWhere } from "../visible-repository-where/index.ts"

const pageSize = 20

export interface RepositoryAuthorsFilters {
  viewerId: string
  query: string
  after: { login: string; id: string } | null
}

/**
 * Lists users with prototypes in the index for the user filter. The viewer is
 * left out because the filter always offers them as "Me".
 */
export async function findRepositoryAuthors(
  database: Pick<PrismaClient, "$queryRaw" | "repository">,
  repositoryId: string,
  filters: RepositoryAuthorsFilters,
  scope: RepositoryScope = null,
) {
  const repository = await database.repository.findFirst({
    where: { id: repositoryId, ...visibleRepositoryWhere(scope) },
    select: { id: true, defaultBranch: true },
  })
  if (!repository) return null

  const search = filters.query ? `%${containsText(filters.query).contains}%` : null
  const after = filters.after
  // Read one extra row to learn whether another page exists.
  const rows = await database.$queryRaw<
    { id: string; login: string; name: string | null; provider: string }[]
  >(Prisma.sql`
    SELECT profile.user_id AS id, profile.login, profile.name, profile.provider
    FROM user_profiles AS profile
    WHERE profile.user_id <> ${filters.viewerId}::uuid
      AND EXISTS (
        SELECT 1 FROM (${selectGalleryAttribution(repository)}) AS attribution
        WHERE attribution.user_id = profile.user_id
      )
      ${search ? Prisma.sql`AND (profile.login ILIKE ${search} OR profile.name ILIKE ${search})` : Prisma.empty}
      ${after ? Prisma.sql`AND (profile.login, profile.user_id) > (${after.login}, ${after.id}::uuid)` : Prisma.empty}
    ORDER BY profile.login, profile.user_id
    LIMIT ${pageSize + 1}
  `)
  const currentRepository = await database.repository.findFirst({
    where: {
      id: repositoryId,
      defaultBranch: repository.defaultBranch,
      ...visibleRepositoryWhere(scope),
    },
    select: { id: true },
  })
  if (!currentRepository) return null
  const authors = rows.slice(0, pageSize).map((author) => ({ ...author, avatarUrl: null }))
  const last = authors.at(-1)
  return {
    authors,
    next: rows.length > pageSize && last ? { login: last.login, id: last.id } : null,
  }
}
