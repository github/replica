import { z } from "zod"
import { Prisma } from "../../../generated/prisma/client.ts"

import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { lockSessionAuthorityChanges } from "../../../repositories/hub-sessions/lock-session-authority-changes/index.ts"
import { createSecurityAudit } from "../../../repositories/security-audits/create-security-audit/index.ts"
import { SessionTerminationConflictError } from "../errors.ts"

const inputSchema = z.object({
  previousDigests: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(2),
  sessionId: z.uuid(),
})

/**
 * Ends the sessions a browser presented when a sign-in replaces its cookie. Callbacks that
 * carried the same cookie may finish in either order, so a later replacement also ends the
 * session an earlier one recorded. The browser keeps at most one live replacement.
 */
export async function replaceHubSessions(
  input: z.input<typeof inputSchema>,
  dependencies: {
    createId(): string
    database: {
      $transaction<Result>(
        operation: (transaction: Prisma.TransactionClient) => Promise<Result>,
        options: {
          isolationLevel: Prisma.TransactionIsolationLevel
          maxWait: number
          timeout: number
        },
      ): Promise<Result>
    }
  },
): Promise<void> {
  const parsed = inputSchema.parse(input)
  if (parsed.previousDigests.length === 0) return
  await dependencies.database
    .$transaction(
      async (transaction) => {
        await lockSessionAuthorityChanges(transaction, { timeoutMs: 500 })
        const previousSessions = await transaction.hubSession.findMany({
          where: { digest: { in: parsed.previousDigests }, id: { not: parsed.sessionId } },
          select: { id: true },
        })
        const previousIds = previousSessions.map((session) => session.id)
        const earlierReplacements = await transaction.hubSessionReplacement.findMany({
          where: { previousSessionId: { in: previousIds }, sessionId: { not: parsed.sessionId } },
          select: { sessionId: true },
        })
        const ending = await transaction.hubSession.findMany({
          where: {
            id: { in: [...previousIds, ...earlierReplacements.map(({ sessionId }) => sessionId)] },
            endedAt: null,
          },
          select: { id: true, membershipId: true },
        })
        await transaction.hubSession.updateMany({
          where: { id: { in: ending.map((session) => session.id) } },
          data: { endedAt: new Date() },
        })
        await transaction.hubSessionReplacement.createMany({
          data: previousIds.map((previousSessionId) => ({
            previousSessionId,
            sessionId: parsed.sessionId,
          })),
          skipDuplicates: true,
        })
        for (const session of ending) {
          await createSecurityAudit(transaction, {
            id: dependencies.createId(),
            type: "session_ended",
            sessionId: session.id,
            membershipId: session.membershipId,
          })
        }
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 5_000,
      },
    )
    .catch((error: unknown) => {
      if (classifyPrismaTransactionError(error) === "retryable") {
        throw new SessionTerminationConflictError({ cause: error })
      }
      throw error
    })
}
