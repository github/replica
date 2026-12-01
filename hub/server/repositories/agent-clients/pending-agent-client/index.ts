import type { Prisma } from "../../../generated/prisma/client.ts"

const pendingLifetime = 10 * 60_000

/** Opening an approval page is still anonymous; only a human approval frees a slot. */
export function pendingAgentClient(now: Date): Prisma.AgentClientWhereInput {
  return {
    authorizations: {
      none: { approvedAt: { not: null }, consumedAt: null, expiresAt: { gt: now } },
    },
    connections: { none: {} },
  }
}

export function pendingRegistrationCutoff(now: Date) {
  return new Date(now.getTime() - pendingLifetime)
}
