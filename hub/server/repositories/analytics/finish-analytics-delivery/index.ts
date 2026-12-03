import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"

export function finishAnalyticsDelivery(
  database: PrismaClient,
  id: string,
  leaseId: string,
  data: Prisma.AnalyticsDeliveryUpdateManyMutationInput,
) {
  return database.analyticsDelivery.updateMany({
    where: { id, leaseId, state: "delivering" },
    data: { ...data, leaseId: null },
  })
}
