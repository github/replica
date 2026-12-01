import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { eligibleDeliveries } from "../eligible-deliveries/index.ts"

export function claimAnalyticsEnqueues(
  database: PrismaClient,
  now: Date,
  cutoff: Date,
  until: Date,
) {
  // Prisma cannot claim a bounded batch with FOR UPDATE SKIP LOCKED and return it atomically.
  return database.$queryRaw<{ id: string }[]>`
    WITH eligible AS (
      ${eligibleDeliveries(now, cutoff)}
      AND (delivery.enqueue_claim_expires_at IS NULL OR delivery.enqueue_claim_expires_at <= ${now})
      ORDER BY delivery.due_at, delivery.id
      LIMIT 100
      FOR UPDATE OF delivery SKIP LOCKED
    )
    UPDATE analytics_deliveries AS delivery
    SET enqueue_claim_expires_at = ${until}, updated_at = ${now}
    FROM eligible WHERE delivery.id = eligible.id
    RETURNING delivery.id
  `
}
