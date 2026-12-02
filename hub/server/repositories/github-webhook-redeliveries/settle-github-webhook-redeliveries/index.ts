import type { PrismaClient } from "../../../generated/prisma/client.ts"

import { active, batchSize } from "./constants.ts"

/**
 * Ends active redeliveries that GitHub delivered or the Hub already processed, then
 * fails those past their redelivery window or out of attempts.
 */
export async function settleGitHubWebhookRedeliveries(
  database: Pick<PrismaClient, "gitHubWebhookDelivery" | "gitHubWebhookRedelivery">,
  {
    deliveredIds,
    keepLease,
    maximumAttempts,
    now,
    staleBefore,
  }: {
    deliveredIds: string[]
    keepLease: () => Promise<boolean>
    maximumAttempts: number
    now: Date
    staleBefore: Date
  },
): Promise<boolean> {
  for (let offset = 0; offset < deliveredIds.length; offset += batchSize) {
    if (!(await keepLease())) return false
    await database.gitHubWebhookRedelivery.updateMany({
      data: { state: "succeeded", failureCode: null, reservationId: null },
      where: {
        id: { in: deliveredIds.slice(offset, offset + batchSize) },
        state: { in: [...active] },
      },
    })
  }
  let after: string | undefined
  while (true) {
    if (!(await keepLease())) return false
    const batch = await database.gitHubWebhookRedelivery.findMany({
      select: { id: true },
      where: { state: { in: [...active] }, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: "asc" },
      take: batchSize,
    })
    if (batch.length === 0) break
    const received = await database.gitHubWebhookDelivery.findMany({
      select: { id: true },
      where: { id: { in: batch.map(({ id }) => id) }, processingComplete: true },
    })
    if (received.length) {
      await database.gitHubWebhookRedelivery.updateMany({
        data: { state: "succeeded", failureCode: null, reservationId: null },
        where: {
          id: { in: received.map(({ id }) => id) },
          state: { in: [...active] },
        },
      })
    }
    after = batch[batch.length - 1]?.id
    if (batch.length < batchSize) break
  }
  if (!(await keepLease())) return false
  await database.gitHubWebhookRedelivery.updateMany({
    data: { state: "failed", failureCode: "window_expired", reservationId: null },
    where: { expiresAt: { lte: now }, state: { in: [...active] } },
  })
  if (!(await keepLease())) return false
  await database.gitHubWebhookRedelivery.updateMany({
    data: { state: "failed", failureCode: "attempts_exhausted", reservationId: null },
    where: {
      attempts: { gte: maximumAttempts },
      OR: [
        { retryAt: { lte: now }, state: "waiting" },
        { reservationId: null, state: "requesting", updatedAt: { lte: staleBefore } },
      ],
    },
  })
  return true
}
