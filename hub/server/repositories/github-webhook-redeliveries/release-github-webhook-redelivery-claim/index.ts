import type { PrismaClient } from "../../../generated/prisma/client.ts"

export async function releaseGitHubWebhookRedeliveryClaim(
  database: Pick<PrismaClient, "gitHubWebhookRedelivery">,
  { attempts, id, retryAt }: { attempts: number; id: string; retryAt: Date },
) {
  await database.gitHubWebhookRedelivery.updateMany({
    data: { attempts: { decrement: 1 }, retryAt, state: "waiting" },
    where: { attempts, id, state: "requesting" },
  })
}
