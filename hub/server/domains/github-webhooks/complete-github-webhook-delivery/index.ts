import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { claimGitHubWebhookDelivery } from "../../../repositories/github-webhook-deliveries/claim-github-webhook-delivery/index.ts"
import { completeGitHubWebhookDelivery as markDeliveryComplete } from "../../../repositories/github-webhook-deliveries/complete-github-webhook-delivery/index.ts"
import type { GitHubWebhookDelivery } from "../../../repositories/github-webhook-deliveries/types.ts"

export async function completeGitHubWebhookDelivery(
  database: Pick<PrismaClient, "gitHubWebhookDelivery">,
  delivery: GitHubWebhookDelivery,
) {
  await claimGitHubWebhookDelivery(database, delivery)
  await markDeliveryComplete(database, delivery.id)
}
