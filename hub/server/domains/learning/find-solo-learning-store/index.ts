import { lstat, readFile, realpath } from "node:fs/promises"
import { resolve } from "node:path"
import { z } from "zod"

import type { Prisma } from "../../../generated/prisma/client.ts"

const configSchema = z
  .object({
    githubRepository: z.object({ id: z.string().regex(/^[1-9]\d{0,19}$/) }).loose(),
  })
  .loose()
  .transform((config) => `github.com/repositories/${config.githubRepository.id}`)
  .or(
    z
      .object({ localRepository: z.object({ id: z.uuid() }).loose() })
      .loose()
      .transform((config) => `local/repositories/${config.localRepository.id}`),
  )

/**
 * Finds a Solo store in a local checkout and rejects paths that resolve outside it.
 * The store keeps either the GitHub or local repository ID that Solo assigned.
 */
export async function findSoloLearningStore(
  database: {
    repository: Pick<Prisma.TransactionClient["repository"], "findUnique">
  },
  repositoryId: string,
): Promise<{ directory: string; repositoryScope: string } | null> {
  const repository = await database.repository.findUnique({
    where: { id: repositoryId },
    select: { githubRepositoryId: true, localPath: true },
  })
  if (!repository?.localPath || repository.githubRepositoryId !== null) return null

  const directory = resolve(repository.localPath, ".replica", "learning")
  const configPath = resolve(directory, "config.json")
  try {
    if ((await realpath(directory)) !== directory) return null
    if (!(await lstat(configPath)).isFile()) return null
    const config = configSchema.safeParse(JSON.parse(await readFile(configPath, "utf8")))
    if (!config.success) return null
    return { directory, repositoryScope: config.data }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) {
      return null
    }
    throw error
  }
}
