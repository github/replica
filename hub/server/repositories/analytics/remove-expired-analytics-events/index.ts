import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function removeExpiredAnalyticsEvents(database: PrismaClient, cutoff: Date) {
  // Prisma cannot limit a delete to a bounded, ordered batch in one statement.
  return database.$executeRaw`
    DELETE FROM analytics_events
    WHERE id IN (SELECT id FROM analytics_events WHERE occurred_at < ${cutoff} ORDER BY occurred_at, id LIMIT 5000)
  `
}
