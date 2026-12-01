import { z } from "zod"

import type { Prisma } from "../../../generated/prisma/client.ts"
import { runLearningCommand } from "../../../integrations/learning/run-learning-command/index.ts"
import { getSoloLearningDirectory } from "../get-solo-learning-directory/index.ts"

const identitySchema = z.object({
  repositoryScope: z.string().min(1),
  storeKey: z.string().regex(/^sha256:[0-9a-f]{64}$/),
})

/** Ask Solo which store is current without resolving a GitHub ID or opening its provider. */
export async function findSoloLearningStore(
  database: { repository: Pick<Prisma.TransactionClient["repository"], "findUnique"> },
  repositoryId: string,
  { cliPath, nodePath }: { cliPath: string; nodePath: string },
) {
  const directory = await getSoloLearningDirectory(database, repositoryId)
  if (!directory) return null
  const identity = identitySchema.parse(
    await runLearningCommand(["inspect-solo-store", "--dir", directory], { cliPath, nodePath }),
  )
  return { directory, ...identity }
}
