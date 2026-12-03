import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"

export async function applyLocalArtifactStorageDefaults(environment: NodeJS.ProcessEnv) {
  environment.ARTIFACT_STORAGE_PROVIDER ||= "filesystem"
  if (environment.ARTIFACT_STORAGE_PROVIDER !== "filesystem") return
  environment.ARTIFACT_STORAGE_DIRECTORY ||= resolve("storage/artifacts")
  await mkdir(environment.ARTIFACT_STORAGE_DIRECTORY, { recursive: true })
}
