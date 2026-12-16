import { join, sep } from "node:path"

import { privatePreviewAddress } from "../../../utils/private-preview-address/index.ts"
import { readArtifactStorageEnvironment } from "../../artifacts/read-artifact-storage-environment/index.ts"

export class PrivatePreviewWriterConfigurationError extends Error {}

export function readPrivatePreviewWriterSettings(
  environment: Readonly<Record<string, string | undefined>>,
) {
  const enabled = environment.HUB_PRIVATE_PREVIEW_WRITE_ENABLED
  const repositories = environment.HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID
  const container = environment.HUB_PRIVATE_PREVIEW_WRITE_CONTAINER
  const directory = environment.HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY
  if (
    enabled === "false" ||
    (enabled === undefined &&
      repositories === undefined &&
      container === undefined &&
      directory === undefined)
  ) {
    return undefined
  }
  if (enabled !== "true") {
    throw new PrivatePreviewWriterConfigurationError(
      "Set HUB_PRIVATE_PREVIEW_WRITE_ENABLED to true or false.",
    )
  }
  // Listed repositories publish until a Hub administrator changes their switch.
  const defaultRepositoryIds = repositories ? repositories.split(",") : []
  if (
    new Set(defaultRepositoryIds).size !== defaultRepositoryIds.length ||
    defaultRepositoryIds.some((repositoryId) => !privatePreviewAddress(repositoryId, "1"))
  ) {
    throw new PrivatePreviewWriterConfigurationError(
      "HUB_PRIVATE_PREVIEW_WRITE_REPOSITORY_ID must be empty or list distinct numeric GitHub repository IDs, separated by commas.",
    )
  }
  let source: ReturnType<typeof readArtifactStorageEnvironment>
  let storage: typeof source
  try {
    source = readArtifactStorageEnvironment(environment)
    storage = readArtifactStorageEnvironment({
      ...environment,
      AZURE_STORAGE_CONTAINER: container,
      ARTIFACT_STORAGE_DIRECTORY: directory,
    })
  } catch {
    throw new PrivatePreviewWriterConfigurationError(
      "Configure ordinary artifact storage and set only HUB_PRIVATE_PREVIEW_WRITE_CONTAINER for Azure or HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY for filesystem storage.",
    )
  }

  if (source.provider === "filesystem" && storage.provider === "filesystem") {
    const sourcePath = join(source.directory, sep)
    const previewPath = join(storage.directory, sep)
    if (sourcePath.startsWith(previewPath) || previewPath.startsWith(sourcePath)) {
      throw new PrivatePreviewWriterConfigurationError(
        "HUB_PRIVATE_PREVIEW_WRITE_DIRECTORY must not overlap ARTIFACT_STORAGE_DIRECTORY.",
      )
    }
    return { defaultRepositoryIds, storage, sourceDirectory: source.directory }
  }
  if (
    source.provider === "azure-blob" &&
    storage.provider === "azure-blob" &&
    source.container === storage.container
  ) {
    throw new PrivatePreviewWriterConfigurationError(
      "HUB_PRIVATE_PREVIEW_WRITE_CONTAINER must differ from AZURE_STORAGE_CONTAINER.",
    )
  }
  return { defaultRepositoryIds, storage }
}
