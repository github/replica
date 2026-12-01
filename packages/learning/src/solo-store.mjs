import { lstat } from "node:fs/promises"
import path from "node:path"
import { digestOf } from "./canonical-json.mjs"
import { placementProblem, realLocation, resolveEnvironment, scopeFromName } from "./config.mjs"
import { LearningError } from "./errors.mjs"
import { createFileLock } from "./providers/lock.mjs"

function unusable() {
  return new LearningError(
    "solo_store_unusable",
    "Check .replica/learning/config.json and the private learning directory in this checkout, then reload.",
  )
}

/** Check the checkout path before creating a lock or opening the configuration. */
async function checkDirectory(directory) {
  const root = path.dirname(path.dirname(directory))
  try {
    if (
      directory !== path.join(root, ".replica", "learning") ||
      (await realLocation(directory)) !== directory
    )
      throw unusable()
    const info = await lstat(directory)
    if (!info.isDirectory() || (process.platform !== "win32" && (info.mode & 0o077) !== 0))
      throw unusable()
  } catch (error) {
    if (error.code === "ENOENT")
      throw new LearningError("solo_setup_required", "Set up local learning in this checkout.")
    throw unusable()
  }
  return root
}

/** Inspect Solo without opening its provider or looking up a GitHub ID. */
async function inspect(directory) {
  const root = await checkDirectory(directory)
  try {
    const config = await lstat(path.join(directory, "config.json"))
    if (!config.isFile()) throw unusable()
    const environment = await resolveEnvironment({ cwd: root, directory, resolveIdentity: false })
    if (
      !environment.configFound ||
      environment.checkout !== root ||
      (await placementProblem(environment, directory))
    )
      throw unusable()
    const { memory, githubRepository, localRepository } = environment.config
    if (memory !== undefined && (!memory || typeof memory !== "object" || Array.isArray(memory)))
      throw unusable()
    const provider = memory?.provider ?? "sqlite"
    // Hub reads durable local files, never a provider module from a prototype checkout.
    if (
      provider !== "sqlite" &&
      provider !== "jsonl" &&
      !(
        provider?.builtin === "sqlite" &&
        typeof provider.file === "string" &&
        provider.file &&
        path.basename(provider.file) === provider.file &&
        !provider.file.startsWith(".")
      )
    )
      throw unusable()
    const origin = environment.legacyScope
    const repositoryScope = localRepository
      ? `local/repositories/${localRepository.id}`
      : origin?.host === "github.com" &&
          githubRepository?.remote === `github.com/${origin.repository}`
        ? `github.com/repositories/${githubRepository.id}`
        : null
    return { environment, repositoryScope, storeKey: digestOf({ directory, provider }) }
  } catch (error) {
    if (error.code === "ENOENT")
      throw new LearningError("solo_setup_required", "Set up local learning in this checkout.")
    throw unusable()
  }
}

export async function inspectSoloStore(directory) {
  const { environment, repositoryScope, storeKey } = await inspect(directory)
  if (!repositoryScope) {
    if (environment.legacyScope?.host !== "github.com")
      throw new LearningError(
        "solo_store_unusable",
        "This checkout has neither a local learning ID nor a GitHub origin. Check its origin and .replica/learning/config.json, then rerun local learning setup.",
      )
    throw new LearningError(
      "solo_identity_unresolved",
      "Start local learning mode in this checkout with the Copilot CLI command printed by setup, then reload.",
    )
  }
  return { repositoryScope, storeKey }
}

/** Keep Solo setup and migration from switching stores before the command finishes. */
export async function withSoloStore({ directory, repository, storeKey, historical }, run) {
  await checkDirectory(directory)
  return createFileLock({ path: path.join(directory, ".config.lock") }).run(async () => {
    const current = await inspect(directory)
    if (current.storeKey !== storeKey || (!historical && current.repositoryScope !== repository))
      throw new LearningError(
        "repository_scope_unavailable",
        "The local learning store changed. Reload before trying again.",
      )
    // Only operation-status can read a historical scope, never a different provider.
    return run({
      ...current.environment,
      hosted: true,
      scope: scopeFromName(repository),
      legacyScope: null,
    })
  })
}
