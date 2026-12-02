import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function releaseGitHubWebhookRedeliveryClaim(
  database: Pick<PrismaClient, "gitHubWebhookRedelivery">,
  { id, reservationId, retryAt }: { id: string; reservationId: string; retryAt: Date },
) {
  await database.gitHubWebhookRedelivery.updateMany({
    data: { reservationId: null, retryAt, state: "waiting" },
    where: { id, reservationId, state: "requesting" },
  })
}
