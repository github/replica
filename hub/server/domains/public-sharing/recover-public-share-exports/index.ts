import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { failStalePublicShareExports } from "../../../repositories/public-sharing/fail-stale-public-share-exports/index.ts"
import { listPublicShareExportWork } from "../../../repositories/public-sharing/list-public-share-export-work/index.ts"
import { markPublicShareExportsAttempted } from "../../../repositories/public-sharing/mark-public-share-exports-attempted/index.ts"
import { revokeRetiredExportLinks } from "../../../repositories/public-sharing/revoke-retired-export-links/index.ts"
import { startRevokingShareLinks } from "../../../repositories/public-sharing/start-revoking-share-links/index.ts"

// An export that has not finished an hour after creation is reported as failed.
const exportDeadline = 60 * 60_000
const defaultBatchSize = 100

/**
 * Finds export links whose storage does not hold their saved policy and enqueues their export
 * work, revocations first. Revocations made outside a revoke request, such as disabling sharing or
 * deleting the prototype's branch, start here. Each pass moves the links it enqueued to the back
 * of the order, so links that keep failing cannot starve the rest.
 */
export async function recoverPublicShareExports(
  database: PrismaClient,
  enqueue: (shareLinkIds: string[]) => Promise<void>,
  now = new Date(),
  batchSize = defaultBatchSize,
) {
  await revokeRetiredExportLinks(database, now)
  await startRevokingShareLinks(database)
  await failStalePublicShareExports(database, new Date(now.getTime() - exportDeadline))
  const work = await listPublicShareExportWork(database, batchSize)
  if (work.length > 0) {
    await enqueue(work)
    await markPublicShareExportsAttempted(database, work, now)
  }
  return work.length
}
