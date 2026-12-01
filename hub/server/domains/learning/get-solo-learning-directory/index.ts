import { resolve } from "node:path"

import type { Prisma } from "../../../generated/prisma/client.ts"

/** Only a locally discovered repository can share the learning store in its checkout. */
export async function getSoloLearningDirectory(
  database: { repository: Pick<Prisma.TransactionClient["repository"], "findUnique"> },
  repositoryId: string,
) {
  const repository = await database.repository.findUnique({
    where: { id: repositoryId },
    select: { githubRepositoryId: true, localPath: true },
  })
  return repository?.localPath && repository.githubRepositoryId === null
    ? resolve(repository.localPath, ".replica", "learning")
    : null
}
