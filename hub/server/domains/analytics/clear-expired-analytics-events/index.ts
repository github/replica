import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { removeExpiredAnalyticsEvents } from "../../../repositories/analytics/remove-expired-analytics-events/index.ts"
import { eventRetentionMs } from "../constants.ts"

export async function clearExpiredAnalyticsEvents(database: PrismaClient) {
  let removed = 0
  const cutoff = new Date(Date.now() - eventRetentionMs)
  for (let batch = 0; batch < 10; batch++) {
    const count = await removeExpiredAnalyticsEvents(database, cutoff)
    removed += count
    if (count < 5_000) break
  }
  return removed
}
