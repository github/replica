import type { Prisma } from "../../../generated/prisma/client.ts"
import { pendingAgentRegistration } from "../../../utils/pending-agent-registration/index.ts"

const registrationLimits = { pending: 100, total: 10_000 }
const clientRetention = 30 * 24 * 60 * 60 * 1000

export async function createAgentClient(
  transaction: Pick<Prisma.TransactionClient, "agentConnection" | "agentClient">,
  data: { id: string; name: string; redirectUris: string[] },
  limits = registrationLimits,
) {
  const now = new Date()
  const { pending, cutoff } = pendingAgentRegistration(now)
  const old = { createdAt: { lte: new Date(now.getTime() - clientRetention) } }
  const noLiveAuthorization = { none: { expiresAt: { gt: now }, consumedAt: null } }

  // Delete expired connections by their own cutoff, so a concurrent renewal wins
  // rather than being cascaded away by a stale parent-row decision.
  await transaction.agentConnection.deleteMany({
    where: {
      client: {
        ...old,
        authorizations: noLiveAuthorization,
        connections: { none: { revokedAt: null, inactiveAt: { gt: now } } },
      },
      OR: [{ revokedAt: { not: null } }, { inactiveAt: { lte: now } }],
    },
  })
  await transaction.agentClient.deleteMany({
    where: {
      createdAt: { lte: cutoff },
      authorizations: noLiveAuthorization,
      connections: { none: {} },
    },
  })
  if ((await transaction.agentClient.count({ where: pending })) >= limits.pending) return null
  if ((await transaction.agentClient.count()) >= limits.total) return null
  return transaction.agentClient.create({ data })
}
