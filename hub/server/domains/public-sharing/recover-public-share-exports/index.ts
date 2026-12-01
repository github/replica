import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { failStalePublicShareExports } from "../../../repositories/public-sharing/fail-stale-public-share-exports/index.ts"
import { listPublicShareExportWork } from "../../../repositories/public-sharing/list-public-share-export-work/index.ts"
import { revokeRetiredExportLinks } from "../../../repositories/public-sharing/revoke-retired-export-links/index.ts"
import { startRevokingShareLinks } from "../../../repositories/public-sharing/start-revoking-share-links/index.ts"

// An export that has not finished an hour after creation is reported as failed.
const exportDeadline = 60 * 60_000
const batchSize = 100

/**
 * Finds export links whose storage does not match their saved state and enqueues their export
 * work. Revocations made outside a revoke request, such as disabling sharing or deleting the
 * prototype's branch, start here.
 */
export async function recoverPublicShareExports(
  database: PrismaClient,
  enqueue: (shareLinkIds: string[]) => Promise<void>,
  now = new Date(),
) {
  await revokeRetiredExportLinks(database, now)
  await startRevokingShareLinks(database)
  await failStalePublicShareExports(database, new Date(now.getTime() - exportDeadline))
  const work = await listPublicShareExportWork(database, now, batchSize)
  if (work.length > 0) await enqueue(work.map(({ id }) => id))
  return work.length
}
