import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"

export async function applyLocalArtifactStorageDefaults(
  environment: NodeJS.ProcessEnv,
  applicationRoot = process.cwd(),
) {
  environment.ARTIFACT_STORAGE_PROVIDER ||= "filesystem"
  if (environment.ARTIFACT_STORAGE_PROVIDER !== "filesystem") return
  environment.ARTIFACT_STORAGE_DIRECTORY ??= resolve(applicationRoot, "storage/artifacts")
  // An explicitly empty directory stays empty so storage configuration rejects it.
  if (environment.ARTIFACT_STORAGE_DIRECTORY) {
    await mkdir(environment.ARTIFACT_STORAGE_DIRECTORY, { recursive: true })
  }
}
