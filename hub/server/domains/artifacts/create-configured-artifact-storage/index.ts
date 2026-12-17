import { readLocalDevelopmentConfiguration } from "../../local-development/read-local-development-configuration/index.ts"
import { createArtifactStorage } from "../create-artifact-storage/index.ts"
import type { ArtifactStorage } from "../create-artifact-storage/types.ts"
import { readArtifactStorageEnvironment } from "../read-artifact-storage-environment/index.ts"

export async function createConfiguredArtifactStorage(
  environment: Readonly<Record<string, string | undefined>>,
): Promise<ArtifactStorage> {
  const settings = readArtifactStorageEnvironment(environment)
  return createArtifactStorage(settings, {
    // Only local development may use a filesystem directory that cannot be pinned.
    allowUnpinnedDirectory:
      settings.provider === "filesystem" && readLocalDevelopmentConfiguration(environment).enabled,
  })
}
