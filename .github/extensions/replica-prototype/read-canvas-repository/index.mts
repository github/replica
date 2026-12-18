import path from "node:path"

import type { CanvasContext } from "../create-canvas-context/index.mjs"
import { readRepositoryName } from "../read-repository-name/index.mjs"

type RepositoryContext = Pick<CanvasContext, "repositoryPath"> & {
  target?: { repository: string | null }
}

export function localRepositoryName(context: RepositoryContext) {
  const localRoot = path.dirname(context.repositoryPath)
  // Callers pass the folder name in either case; credentials and Hub origins use lowercase names.
  const localRepository = `local/${path.basename(context.repositoryPath)}`.toLowerCase()
  return context.target?.repository?.toLowerCase() === localRepository &&
    path.basename(localRoot) === "prototypes" &&
    path.basename(path.dirname(localRoot)) === ".local"
    ? localRepository
    : null
}

export async function readCanvasRepository(context: RepositoryContext) {
  const repository = await readRepositoryName(context.repositoryPath)
  const localRepository = localRepositoryName(context)

  return {
    repository: localRepository ?? repository.repository,
    githubRepository: repository.repository,
    legacyRepository: repository.legacyRepository,
    local: localRepository !== null,
  }
}
