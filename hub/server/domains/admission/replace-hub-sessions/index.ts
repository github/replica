import { z } from "zod"
import { Prisma } from "../../../generated/prisma/client.ts"

import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { replaceHubSessionRecords } from "../../../repositories/hub-sessions/replace-hub-session-records/index.ts"
import { lockSessionAuthorityChanges } from "../../../repositories/hub-sessions/lock-session-authority-changes/index.ts"
import { createSecurityAudit } from "../../../repositories/security-audits/create-security-audit/index.ts"
import { SessionTerminationConflictError } from "../errors.ts"

const inputSchema = z.object({
  previousDigest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  sessionId: z.uuid(),
  unchainedDigests: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(1),
})

/**
 * Ends the sessions a browser presented when a sign-in replaces its cookie. Callbacks that
 * carried the same trusted cookie may finish in any order, so each replacement joins that
 * cookie's replacement family and ends every other session in it. A cookie another host could
 * set ends without joining a family, so it cannot link sessions across accounts.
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
  if (!parsed.previousDigest && parsed.unchainedDigests.length === 0) return
  await dependencies.database
    .$transaction(
      async (transaction) => {
        await lockSessionAuthorityChanges(transaction, { timeoutMs: 500 })
        const ending = await replaceHubSessionRecords(transaction, parsed)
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
