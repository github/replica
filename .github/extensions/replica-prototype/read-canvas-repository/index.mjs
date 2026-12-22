import path from "node:path"
import { readRepositoryName } from "../read-repository-name/index.mjs"
export function localRepositoryName(context) {
  const localRoot = path.dirname(context.repositoryPath)
  // Callers pass the folder name in either case; credentials and Hub origins use lowercase names.
  const localRepository = `local/${path.basename(context.repositoryPath)}`.toLowerCase()
  return context.target?.repository?.toLowerCase() === localRepository &&
    path.basename(localRoot) === "prototypes" &&
    path.basename(path.dirname(localRoot)) === ".local"
    ? localRepository
    : null
}
export async function readCanvasRepository(context) {
  const repository = await readRepositoryName(context.repositoryPath)
  const localRepository = localRepositoryName(context)
  return {
    repository: localRepository ?? repository.repository,
    githubRepository: repository.repository,
    legacyRepository: repository.legacyRepository,
    local: localRepository !== null,
  }
}
