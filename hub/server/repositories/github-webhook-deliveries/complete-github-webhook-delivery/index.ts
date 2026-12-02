import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function completeGitHubWebhookDelivery(
  database: Pick<PrismaClient, "gitHubWebhookDelivery">,
  id: string,
) {
  await database.gitHubWebhookDelivery.update({
    data: { processingComplete: true },
    where: { id },
  })
}
