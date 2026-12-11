import path from "node:path"
import { readRepositoryName } from "../read-repository-name/index.mjs"
export async function readCanvasRepository(context) {
  const repository = await readRepositoryName(context.repositoryPath)
  const targetRepository = context.target?.repository
  const localRoot = path.dirname(context.repositoryPath)
  // Callers pass the folder name in either case; credentials and Hub origins use lowercase names.
  const localRepository = `local/${path.basename(context.repositoryPath)}`.toLowerCase()
  const local =
    targetRepository?.toLowerCase() === localRepository &&
    path.basename(localRoot) === "prototypes" &&
    path.basename(path.dirname(localRoot)) === ".local"
  return {
    repository: local ? localRepository : repository.repository,
    githubRepository: repository.repository,
    legacyRepository: repository.legacyRepository,
    local,
  }
}
