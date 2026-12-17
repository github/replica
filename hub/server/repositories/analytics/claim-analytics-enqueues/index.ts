import type { PrismaClient } from "../../../generated/prisma/client.ts"

export function claimAnalyticsEnqueues(
  database: PrismaClient,
  now: Date,
  cutoff: Date,
  until: Date,
) {
  // Prisma cannot claim a bounded batch with FOR UPDATE SKIP LOCKED and return it atomically.
  return database.$queryRaw<{ id: string }[]>`
    WITH eligible AS (
      SELECT delivery.id
      FROM analytics_deliveries AS delivery
      JOIN analytics_destinations AS destination ON destination.id = delivery.destination_id
      JOIN analytics_events AS event ON event.id = delivery.event_id
      JOIN repositories AS repository ON repository.id = delivery.repository_id
      WHERE delivery.state IN ('pending', 'retryable', 'delivering')
        AND delivery.due_at <= ${now}
        AND destination.enabled
        AND delivery.destination_revision = destination.revision
        AND event.event_name = ANY(destination.event_types)
        AND event.occurred_at >= ${cutoff}
        AND repository.removed_at IS NULL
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
