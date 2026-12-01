import { access } from "node:fs/promises"
import { resolve } from "node:path"

import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root/index.ts"

/**
 * Finds a repository's private learning folder. Without a shared database, a repository
 * that never used learnings has no store yet, so readers get null rather than an error.
 * Local Hub passes a local learning store found in the checkout instead.
 */
export async function findLearningStore(input: {
  applicationRoot?: string
  learningDatabaseUrl?: string
  repositoryId: string
  root: string
  soloDirectory?: string
  staticDirectories: string[]
}): Promise<string | null> {
  if (input.soloDirectory) return input.soloDirectory
  const applicationRoot = input.applicationRoot ?? process.cwd()
  const directory = await validatePrivateStorageRoot(
    resolve(input.root, "repositories", input.repositoryId),
    {
      applicationRoot,
      excludedDirectories: input.staticDirectories,
      name: "REPLICA_LEARNING_ROOT",
      publicRoot: resolve(applicationRoot, "public"),
    },
  )
  if (input.learningDatabaseUrl) return directory
  try {
    await access(resolve(directory, "config.json"))
    return directory
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    return null
  }
}
