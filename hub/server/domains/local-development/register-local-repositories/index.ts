import type { Logger } from "pino"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { discoverLocalRepositories } from "../../../integrations/git/discover-local-repositories/index.ts"
import type { LocalRepositoryDiscovery } from "../../../integrations/git/discover-local-repositories/types.ts"
import { findLocalDeveloper } from "../../../repositories/local-builds/find-local-developer/index.ts"
import { registerLocalRepository } from "../../../repositories/local-repositories/register-local-repository/index.ts"

/**
 * Lists every checkout under the local prototype root in Hub when the development API
 * starts. People can then open Learnings for a checkout without running local Builds
 * first. Builds stay opt-in because they can be slow.
 */
export async function registerLocalRepositories({
  database,
  prototypeRoot,
  logger,
  discover = discoverLocalRepositories,
}: {
  database: PrismaClient
  prototypeRoot: string
  logger: Logger
  discover?: (root: string) => Promise<LocalRepositoryDiscovery>
}) {
  const localDeveloper = await findLocalDeveloper(database)
  if (!localDeveloper) {
    logger.info("Sign in as the local developer, then restart to list local checkouts")
    return { registered: 0 }
  }
  const discovery = await discover(prototypeRoot)
  for (const failure of discovery.failures) {
    logger.warn(
      { repositoryPath: failure.path, errorType: failure.errorType },
      "Local repository discovery failed",
    )
  }
  for (const repository of discovery.repositories) {
    await database.$transaction((transaction) =>
      registerLocalRepository(transaction, {
        repositoryPath: repository.path,
        repositoryName: repository.name,
        defaultBranch: repository.defaultBranch,
        localUserId: localDeveloper.userId,
      }),
    )
  }
  logger.info({ registered: discovery.repositories.length }, "Local checkouts listed in Hub")
  return { registered: discovery.repositories.length }
}
