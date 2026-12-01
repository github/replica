import { listExpiredPublicShareExports } from "../../../repositories/public-sharing/list-expired-public-share-exports/index.ts"
import { markPublicShareFilesDeleted } from "../../../repositories/public-sharing/mark-public-share-files-deleted/index.ts"
import { runInBatches } from "../../../utils/run-in-batches/index.ts"
import { publicShareStorageKey } from "../../public-share-export/public-share-storage-key/index.ts"
import { PublicShareExportError } from "../errors.ts"
import type { PublicShareExportDependencies } from "../synchronize-public-share-export/index.ts"

// Waiting an hour lets an export interrupted by revocation stop writing before its files go.
const settleTime = 60 * 60_000
const defaults = { batchSize: 50, budgetMs: 10 * 60_000 }
const deleteConcurrency = 16

async function deleteKeys(
  exports: PublicShareExportDependencies["exports"],
  keys: readonly string[],
) {
  await runInBatches(keys, deleteConcurrency, async (key) => {
    if ((await exports.delete(key)).status === "unavailable") {
      throw new PublicShareExportError("destination-unavailable")
    }
  })
}

/**
 * Deletes every object under one share's prefix, the policy first so the link stops before its
 * files go. It lists the prefix rather than trusting a manifest, so an interrupted or conflicting
 * copy is removed too, and it reports success only when a final listing is empty.
 */
async function deleteShare(exports: PublicShareExportDependencies["exports"], shareId: string) {
  const policy = publicShareStorageKey(shareId, { kind: "policy" })
  const manifest = publicShareStorageKey(shareId, { kind: "manifest" })
  if (!policy || !manifest) throw new PublicShareExportError("invalid-package")
  const prefix = `shares/${shareId}/`
  await deleteKeys(exports, [policy])
  await deleteKeys(exports, [manifest])
  const remaining = await exports.list(prefix)
  if (remaining.status !== "ok") throw new PublicShareExportError("destination-unavailable")
  await deleteKeys(exports, remaining.keys)
  const after = await exports.list(prefix)
  if (after.status !== "ok" || after.keys.length > 0) {
    throw new PublicShareExportError("destination-unavailable")
  }
}

/**
 * Deletes the copied files, manifest and policy of revoked, failed and expired exports, working
 * through every eligible link until the time budget runs out. Hub keeps the share record. A link
 * that cannot be cleaned now is skipped for this run, so it cannot block later links, and retried
 * on the next run.
 */
export async function deletePublicShareExportFiles(
  dependencies: PublicShareExportDependencies,
  now = new Date(),
  { batchSize, budgetMs } = defaults,
) {
  const { database, exports, logger } = dependencies
  const endedBefore = new Date(now.getTime() - settleTime)
  const deadline = Date.now() + budgetMs
  let deleted = 0
  let afterId: string | undefined
  while (Date.now() < deadline) {
    const links = await listExpiredPublicShareExports(database, {
      endedBefore,
      afterId,
      take: batchSize,
    })
    if (links.length === 0) break
    for (const { id, publicId } of links) {
      if (Date.now() >= deadline) break
      try {
        await deleteShare(exports, publicId)
        if (await markPublicShareFilesDeleted(database, { id, deletedAt: new Date() })) deleted++
        // A writer that confirmed just before the mark may have recreated the policy. Later
        // writers see the mark and remove their own writes.
        await deleteKeys(exports, [publicShareStorageKey(publicId, { kind: "policy" })!])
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
    afterId = links.at(-1)?.id
  }
  return deleted
}
