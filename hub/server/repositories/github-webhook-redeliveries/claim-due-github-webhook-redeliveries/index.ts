import { randomUUID } from "node:crypto"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import type { ClaimedGitHubWebhookRedelivery } from "../types.ts"

/**
 * Reserves due redeliveries, including requests abandoned by a stopped worker.
 */
export async function claimDueGitHubWebhookRedeliveries(
  database: Pick<PrismaClient, "gitHubWebhookRedelivery">,
  {
    limit,
    maximumAttempts,
    now,
    staleBefore,
  }: {
    limit: number
    maximumAttempts: number
    now: Date
    staleBefore: Date
  },
): Promise<ClaimedGitHubWebhookRedelivery[]> {
  const due = await database.gitHubWebhookRedelivery.findMany({
    orderBy: { retryAt: "asc" },
    select: { attempts: true, githubDeliveryId: true, id: true, reservationId: true, state: true },
    take: limit,
    where: {
      attempts: { lt: maximumAttempts },
      OR: [
        { retryAt: { lte: now }, state: { in: ["pending", "waiting"] } },
        { state: "requesting", updatedAt: { lte: staleBefore } },
      ],
    },
  })
  const claimed: ClaimedGitHubWebhookRedelivery[] = []
  for (const row of due) {
    const reservationId = randomUUID()
    const { count } = await database.gitHubWebhookRedelivery.updateMany({
      data: { reservationId, state: "requesting" },
      where: {
        attempts: { equals: row.attempts, lt: maximumAttempts },
        id: row.id,
        reservationId: row.reservationId,
        state: row.state,
        ...(row.state === "requesting"
          ? { updatedAt: { lte: staleBefore } }
          : { retryAt: { lte: now } }),
      },
    })
    if (count === 1) {
      claimed.push({
        attempts: row.attempts,
        githubDeliveryId:
          row.githubDeliveryId <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(row.githubDeliveryId)
            : row.githubDeliveryId.toString(),
        id: row.id,
        reservationId,
      })
    }
  }
  return claimed
}
