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
    maximumAttempts,
    now,
    staleBefore,
  }: { deliveredIds: string[]; maximumAttempts: number; now: Date; staleBefore: Date },
): Promise<void> {
  for (let offset = 0; offset < deliveredIds.length; offset += batchSize) {
    await database.gitHubWebhookRedelivery.updateMany({
      data: { state: "succeeded", failureCode: null },
      where: {
        id: { in: deliveredIds.slice(offset, offset + batchSize) },
        state: { in: [...active] },
      },
    })
  }
  let after: string | undefined
  while (true) {
    const batch = await database.gitHubWebhookRedelivery.findMany({
      select: { id: true },
      where: { state: { in: [...active] }, ...(after ? { id: { gt: after } } : {}) },
      orderBy: { id: "asc" },
      take: batchSize,
    })
    if (batch.length === 0) break
    const received = await database.gitHubWebhookDelivery.findMany({
      select: { id: true },
      where: { id: { in: batch.map(({ id }) => id) } },
    })
    if (received.length) {
      await database.gitHubWebhookRedelivery.updateMany({
        data: { state: "succeeded", failureCode: null },
        where: {
          id: { in: received.map(({ id }) => id) },
          state: { in: [...active] },
        },
      })
    }
    after = batch[batch.length - 1]?.id
    if (batch.length < batchSize) break
  }
  await database.gitHubWebhookRedelivery.updateMany({
    data: { state: "failed", failureCode: "window_expired" },
    where: { expiresAt: { lte: now }, state: { in: [...active] } },
  })
  await database.gitHubWebhookRedelivery.updateMany({
    data: { state: "failed", failureCode: "attempts_exhausted" },
    where: {
      attempts: { gte: maximumAttempts },
      OR: [
        { retryAt: { lte: now }, state: "waiting" },
        { state: "requesting", updatedAt: { lte: staleBefore } },
      ],
    },
  })
}
