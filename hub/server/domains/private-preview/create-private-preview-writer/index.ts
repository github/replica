import { stat } from "node:fs/promises"

import { withArtifactDirectory } from "../../../integrations/filesystem/with-artifact-directory/index.ts"
import { createArtifactStorage } from "../../artifacts/create-artifact-storage/index.ts"
import type { ArtifactStorage } from "../../artifacts/create-artifact-storage/types.ts"
import type { readPrivatePreviewWriterSettings } from "../read-writer-settings/index.ts"

export function createPrivatePreviewWriter(
  settings: NonNullable<ReturnType<typeof readPrivatePreviewWriterSettings>>,
  repositoryId: string,
) {
  let destination: Promise<ArtifactStorage> | undefined

  async function openDestination() {
    if (settings.storage.provider === "filesystem" && settings.sourceDirectory) {
      function readIdentity(path: string) {
        return stat(path, { bigint: true })
      }
      const [ordinary, preview] = await Promise.all([
        withArtifactDirectory(settings.sourceDirectory, readIdentity),
        withArtifactDirectory(settings.storage.directory, readIdentity),
      ])
      if (ordinary.dev === preview.dev && ordinary.ino === preview.ino) {
        throw new Error("The filesystem destination is the ordinary artifacts directory.")
      }
    }
    return createArtifactStorage(settings.storage)
  }

  const storage: Pick<ArtifactStorage, "read" | "write"> = {
    async read(key) {
      return (await (destination ??= openDestination())).read(key)
    },
    async write(key, bytes, mode) {
      return (await (destination ??= openDestination())).write(key, bytes, mode)
    },
  }
  return { repositoryId, storage }
}
