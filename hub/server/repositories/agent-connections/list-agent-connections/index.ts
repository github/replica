import type { Prisma } from "../../../generated/prisma/client.ts"

export function listAgentConnections(
  database: Pick<Prisma.TransactionClient, "agentConnection">,
  owner: {
    membershipId: string
    externalIdentityId: string
    providerRevisionId: string
    revocationRevision: number
  },
) {
  const now = new Date()
  return database.agentConnection.findMany({
    where: {
      ...owner,
      revokedAt: null,
      inactiveAt: { gt: now },
      session: { is: { endedAt: null, expiresAt: { gt: now } } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      createdAt: true,
      lastUsedAt: true,
      inactiveAt: true,
      client: { select: { name: true } },
    },
  })
}
