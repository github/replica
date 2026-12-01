import { Prisma } from "../../../generated/prisma/client.ts"

export function eligibleDeliveries(now: Date, cutoff: Date) {
  return Prisma.sql`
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
  `
}
