import type { Prisma } from "../../../generated/prisma/client.ts"
import { pendingAgentClient, pendingRegistrationCutoff } from "../pending-agent-client/index.ts"

export function findAgentClient(
  database: Pick<Prisma.TransactionClient, "agentClient">,
  id: string,
) {
  const now = new Date()
  return database.agentClient.findFirst({
    where: {
      id,
      NOT: { ...pendingAgentClient(now), createdAt: { lte: pendingRegistrationCutoff(now) } },
    },
  })
}
