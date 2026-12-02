import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { claimGitHubWebhookDelivery } from "../claim-github-webhook-delivery/index.ts"
import type { GitHubWebhookDelivery } from "../types.ts"

export async function completeGitHubWebhookDelivery(
  database: Pick<PrismaClient, "gitHubWebhookDelivery">,
  delivery: GitHubWebhookDelivery,
) {
  await claimGitHubWebhookDelivery(database, delivery)
  await database.gitHubWebhookDelivery.update({
    data: { processingComplete: true },
    where: { id: delivery.id },
  })
}
