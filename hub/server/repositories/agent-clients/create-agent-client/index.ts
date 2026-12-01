import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { lockAgentClientLifecycle } from "../lock-agent-client-lifecycle/index.ts"
import { pendingAgentClient, pendingRegistrationCutoff } from "../pending-agent-client/index.ts"

const registrationLimits = { pending: 100, total: 10_000 }
const clientRetention = 30 * 24 * 60 * 60 * 1000

export async function createAgentClient(
  database: Pick<PrismaClient, "$transaction">,
  data: { id: string; name: string; redirectUris: string[] },
  limits = registrationLimits,
) {
  return database.$transaction(async (transaction) => {
    await lockAgentClientLifecycle(transaction, "register")
    const now = new Date()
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
        createdAt: { lte: pendingRegistrationCutoff(now) },
        authorizations: noLiveAuthorization,
        connections: { none: {} },
      },
    })
    if ((await transaction.agentClient.count({ where: pendingAgentClient(now) })) >= limits.pending)
      return null
    if ((await transaction.agentClient.count()) >= limits.total) return null
    return transaction.agentClient.create({ data })
  })
}
