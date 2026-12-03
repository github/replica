import { readZipArchive } from "../../../utils/read-zip-archive/index.ts"
import { ZipArchiveError } from "../../../utils/read-zip-archive/errors.ts"
import {
  maximumBuildPackageEntries,
  maximumDistFileBytes,
  maximumScreenshotBytes,
  maximumTemplateManifestBytes,
} from "../constants.ts"
import { BuildPackageError } from "../errors.ts"
import { normalizeBuildArtifactPath } from "../normalize-build-artifact-path/index.ts"

function maximumEntryBytes(name: string) {
  if (name === "templates.json") return maximumTemplateManifestBytes
  if (name === "screenshots.json") return 1_024
  return name.startsWith("screenshots/") ? maximumScreenshotBytes : maximumDistFileBytes
}

/**
 * Lists a downloaded Build artifact ZIP as normalized, bounded files. Each file's `read()`
 * extracts it on demand, so callers need not hold the whole package at once.
 */
export function readZipPackage(archive: Buffer, maximumTotalBytes: number) {
  let entries
  try {
    entries = readZipArchive(archive, {
      maximumEntries: maximumBuildPackageEntries,
      maximumEntryBytes,
      maximumTotalBytes,
    })
  } catch (error) {
    if (error instanceof ZipArchiveError) throw new BuildPackageError(error.message)
    throw error
  }
  return entries.map(({ name, size, read }) => {
    const path = normalizeBuildArtifactPath(name)
    if (!path) throw new BuildPackageError("The package contains an unsafe file path.")
    return {
      path,
      size,
      read: () => {
        try {
          return read()
        } catch (error) {
          if (error instanceof ZipArchiveError) throw new BuildPackageError(error.message)
          throw error
        }
      },
    }
  })
}
