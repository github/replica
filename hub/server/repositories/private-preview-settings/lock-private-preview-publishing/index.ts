import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Locks a connected GitHub repository so changes to its publishing switch are serialized.
 * NO KEY UPDATE still lets other rows reference the repository while the change commits.
 */
export async function lockPrivatePreviewPublishing(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  repositoryId: string,
) {
  const rows = await database.$queryRaw<Array<{ id: string; githubRepositoryId: bigint }>>`
    SELECT id, github_repository_id AS "githubRepositoryId"
    FROM repositories
    WHERE id = ${repositoryId}::uuid
      AND github_repository_id IS NOT NULL
      AND local_path IS NULL
      AND removed_at IS NULL
    FOR NO KEY UPDATE
  `
  const repository = rows[0]
  return repository
    ? { id: repository.id, githubRepositoryId: String(repository.githubRepositoryId) }
    : null
}
