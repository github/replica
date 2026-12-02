import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function beginGitHubWebhookRedeliveryAttempt(
  database: Pick<PrismaClient, "gitHubWebhookRedelivery">,
  { attempts, id, reservationId }: { attempts: number; id: string; reservationId: string },
) {
  // Clearing the reservation records dispatch intent; the request may have reached GitHub.
  const { count } = await database.gitHubWebhookRedelivery.updateMany({
    data: { attempts: { increment: 1 }, reservationId: null },
    where: { attempts, id, reservationId, state: "requesting" },
  })
  return count === 1
}
