import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function releaseAnalyticsEnqueue(
  database: PrismaClient,
  id: string,
  claimedUntil: Date,
) {
  await database.analyticsDelivery.updateMany({
    where: { id, enqueueClaimExpiresAt: claimedUntil },
    data: { enqueueClaimExpiresAt: null },
  })
}
