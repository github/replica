import { listExpiredPublicShareExports } from "../../../repositories/public-sharing/list-expired-public-share-exports/index.ts"
import { findPublicShareExport } from "../../../repositories/public-sharing/find-public-share-export/index.ts"
import { markPublicShareFilesDeleted } from "../../../repositories/public-sharing/mark-public-share-files-deleted/index.ts"
import { runInBatches } from "../../../utils/run-in-batches/index.ts"
import { publicShareStorageKey } from "../../public-share-export/public-share-storage-key/index.ts"
import {
  maximumPublicShareManifestBytes,
  publicShareManifestSchema,
} from "../../public-share-export/types.ts"
import { PublicShareExportError } from "../errors.ts"
import { readPublicShareSource } from "../read-public-share-source/index.ts"
import type { PublicShareExportDependencies } from "../synchronize-public-share-export/index.ts"

// Waiting an hour lets an export interrupted by revocation stop writing before its files go.
const settleTime = 60 * 60_000
const batchSize = 50

async function readCopiedDigests(
  { artifacts, exports }: Pick<PublicShareExportDependencies, "artifacts" | "exports">,
  link: NonNullable<Awaited<ReturnType<typeof findPublicShareExport>>>,
) {
  const key = publicShareStorageKey(link.publicId, { kind: "manifest" })!
  const manifest = await exports.read(key, maximumPublicShareManifestBytes)
  if (manifest.status === "ok") {
    let value: unknown
    try {
      value = JSON.parse(manifest.bytes.toString("utf8"))
    } catch {
      value = null
    }
    const parsed = publicShareManifestSchema.safeParse(value)
    if (parsed.success) return Object.values(parsed.data.files).map(({ sha256 }) => sha256)
  }
  if (manifest.status === "unavailable") throw new PublicShareExportError("destination-unavailable")
  // Without a manifest the copy stopped early. Exports read every source before writing, so
  // the Build's own files name every object it could have written.
  try {
    return (await readPublicShareSource(artifacts, link)).map(({ sha256 }) => sha256)
  } catch (error) {
    if (error instanceof PublicShareExportError && error.permanent) return []
    throw error
  }
}

/**
 * Deletes the copied files, manifest and policy of revoked, failed and expired exports. Hub keeps
 * the share record. A link that cannot be cleaned now is retried on the next run.
 */
export async function deletePublicShareExportFiles(
  dependencies: PublicShareExportDependencies,
  now = new Date(),
) {
  const { database, exports, logger } = dependencies
  const links = await listExpiredPublicShareExports(
    database,
    new Date(now.getTime() - settleTime),
    batchSize,
  )
  let deleted = 0
  for (const { id } of links) {
    const link = await findPublicShareExport(database, id)
    if (!link || link.filesDeletedAt) continue
    try {
      const digests = await readCopiedDigests(dependencies, link)
      const keys = [
        ...[...new Set(digests)].map((sha256) =>
          publicShareStorageKey(link.publicId, { kind: "file", sha256 }),
        ),
        publicShareStorageKey(link.publicId, { kind: "manifest" }),
        publicShareStorageKey(link.publicId, { kind: "policy" }),
      ]
      await runInBatches(keys, 4, async (key) => {
        if (!key || (await exports.delete(key)).status === "unavailable") {
          throw new PublicShareExportError("destination-unavailable")
        }
      })
      if (await markPublicShareFilesDeleted(database, { id, deletedAt: new Date() })) deleted++
    } catch (error) {
      logger.warn(
        {
          shareLinkId: id,
          reason: error instanceof PublicShareExportError ? error.reason : "unexpected",
        },
        "Public share export files were not deleted; the next run retries",
      )
    }
  }
  return deleted
}
