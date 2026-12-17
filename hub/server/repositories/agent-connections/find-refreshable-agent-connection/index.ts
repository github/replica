import type { Prisma } from "../../../generated/prisma/client.ts"

/** Finds the live connection a refresh token belongs to without using the token. */
export function findRefreshableAgentConnection(
  database: Pick<Prisma.TransactionClient, "agentConnection">,
  clientId: string,
  refreshDigest: string,
) {
  const now = new Date()
  return database.agentConnection.findFirst({
    where: {
      clientId,
      refreshDigest,
      revokedAt: null,
      inactiveAt: { gt: now },
      session: { is: { endedAt: null, expiresAt: { gt: now } } },
    },
    select: {
      sessionId: true,
      membershipId: true,
      externalIdentityId: true,
      providerRevisionId: true,
      revocationRevision: true,
    },
  })
}
