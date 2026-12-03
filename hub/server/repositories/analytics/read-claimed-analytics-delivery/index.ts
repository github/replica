import type { PrismaClient } from "../../../generated/prisma/client.ts"

export function readClaimedAnalyticsDelivery(
  database: PrismaClient,
  id: string,
  leaseId: string,
  cutoff: Date,
) {
  return database.analyticsDelivery.findFirst({
    where: {
      id,
      leaseId,
      state: "delivering",
      destination: { enabled: true, repository: { removedAt: null } },
      event: { occurredAt: { gte: cutoff } },
    },
    include: { event: true, destination: true },
  })
}
