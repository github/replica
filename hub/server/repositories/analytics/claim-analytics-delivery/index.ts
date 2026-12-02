import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function claimAnalyticsDelivery(
  database: PrismaClient,
  id: string,
  leaseId: string,
  now: Date,
  cutoff: Date,
  leaseUntil: Date,
  maximumAttempts: number,
) {
  // Prisma cannot acquire a nonblocking row lease and return its attempt count atomically.
  const rows = await database.$queryRaw<{ attempts: number; leaseId: string | null }[]>`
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
        AND delivery.id = ${id}::uuid
      FOR UPDATE OF delivery SKIP LOCKED
    )
    UPDATE analytics_deliveries AS delivery
    SET lease_id = CASE WHEN attempts < ${maximumAttempts} THEN ${leaseId}::uuid ELSE NULL END,
        state = (CASE WHEN attempts < ${maximumAttempts} THEN 'delivering' ELSE 'failed' END)::"AnalyticsDeliveryState",
        failure_code = CASE WHEN attempts < ${maximumAttempts} THEN failure_code ELSE 'attempts_exhausted' END,
        attempts = LEAST(attempts + 1, ${maximumAttempts}),
        due_at = ${leaseUntil},
        enqueue_claim_expires_at = NULL,
        updated_at = ${now}
    FROM eligible WHERE delivery.id = eligible.id
    RETURNING delivery.attempts, delivery.lease_id AS "leaseId"
  `
  return rows[0]?.leaseId ? rows[0].attempts : null
}
