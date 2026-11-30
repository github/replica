import type { PrismaClient } from "../../../generated/prisma/client.ts"

const maximumRetainedClients = 10_000
const clientRetention = 30 * 24 * 60 * 60 * 1000
const registrationLockKey = 5_901_241_338_721_113n

export async function createAgentClient(
  database: Pick<PrismaClient, "$transaction">,
  data: { id: string; name: string; redirectUris: string[] },
) {
  return database.$transaction(async (transaction) => {
    const now = new Date()

    // Keep concurrent anonymous registrations within the retained-client limit.
    await transaction.$executeRaw`SELECT pg_advisory_xact_lock(${registrationLockKey})`
    await transaction.agentClient.deleteMany({
      where: {
        createdAt: { lt: new Date(now.getTime() - clientRetention) },
        authorizations: { none: { expiresAt: { gt: now }, consumedAt: null } },
        connections: { none: { revokedAt: null, inactiveAt: { gt: now } } },
      },
    })
    if ((await transaction.agentClient.count()) >= maximumRetainedClients) return null
    return transaction.agentClient.create({ data })
  })
}
