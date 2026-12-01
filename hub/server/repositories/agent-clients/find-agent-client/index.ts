import type { Prisma } from "../../../generated/prisma/client.ts"
import { pendingAgentRegistration } from "../../../utils/pending-agent-registration/index.ts"

export function findAgentClient(
  database: Pick<Prisma.TransactionClient, "agentClient">,
  id: string,
) {
  const { pending, cutoff } = pendingAgentRegistration(new Date())
  return database.agentClient.findFirst({
    where: {
      id,
      NOT: { ...pending, createdAt: { lte: cutoff } },
    },
  })
}
