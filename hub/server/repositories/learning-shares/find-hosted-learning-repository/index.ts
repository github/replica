import type { Prisma } from "../../../generated/prisma/client.ts"

/** A local checkout never sends or receives another repository's wording. */
export function findHostedLearningRepository(
  database: Pick<Prisma.TransactionClient, "repository">,
  repositoryId: string,
) {
  return database.repository.findFirst({
    where: {
      id: repositoryId,
      removedAt: null,
      localPath: null,
      githubRepositoryId: { not: null },
    },
    select: { id: true },
  })
}
