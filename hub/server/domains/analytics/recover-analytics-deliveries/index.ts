import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { claimAnalyticsEnqueues } from "../../../repositories/analytics/claim-analytics-enqueues/index.ts"
import { releaseAnalyticsEnqueue } from "../../../repositories/analytics/release-analytics-enqueue/index.ts"
import { eventRetentionMs } from "../constants.ts"

export async function recoverAnalyticsDeliveries(
  database: PrismaClient,
  enqueue: (deliveryId: string) => Promise<unknown>,
) {
  const now = new Date()
  const claimedUntil = new Date(now.getTime() + 15 * 60_000)
  const cutoff = new Date(now.getTime() - eventRetentionMs)
  const rows = await claimAnalyticsEnqueues(database, now, cutoff, claimedUntil)
  let queueFailed = false
  for (const { id } of rows) {
    try {
      await enqueue(id)
    } catch {
      await releaseAnalyticsEnqueue(database, id, claimedUntil)
      queueFailed = true
    }
  }
  if (queueFailed) throw new Error("Could not enqueue all analytics deliveries.")
  return rows.length
}
