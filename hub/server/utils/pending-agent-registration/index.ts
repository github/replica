import type { Prisma } from "../../generated/prisma/client.ts"

const pendingLifetime = 10 * 60_000

/** Opening an approval page is still anonymous; only a human approval frees a slot. */
export function pendingAgentRegistration(now: Date) {
  return {
    cutoff: new Date(now.getTime() - pendingLifetime),
    pending: {
      authorizations: {
        none: { approvedAt: { not: null }, consumedAt: null, expiresAt: { gt: now } },
      },
      connections: { none: {} },
    } satisfies Prisma.AgentClientWhereInput,
  }
}
