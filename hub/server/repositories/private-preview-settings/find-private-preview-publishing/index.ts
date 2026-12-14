import type { Prisma } from "../../../generated/prisma/client.ts"

/** A connected GitHub repository and its explicit publishing switch, if an administrator set one. */
export async function findPrivatePreviewPublishing(
  database: Pick<Prisma.TransactionClient, "repository">,
  githubRepositoryId: string,
) {
  const repository = await database.repository.findFirst({
    where: { githubRepositoryId: BigInt(githubRepositoryId), localPath: null, removedAt: null },
    select: { privatePreviewSetting: { select: { publishingEnabled: true } } },
  })
  if (!repository) return null
  return {
    githubRepositoryId,
    publishingEnabled: repository.privatePreviewSetting?.publishingEnabled ?? null,
  }
}
