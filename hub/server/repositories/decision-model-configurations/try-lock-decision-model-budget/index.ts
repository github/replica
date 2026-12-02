import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Takes the repository's decision budget lock for the current transaction.
 * Prisma cannot express advisory locks. The key matches
 * `withDecisionModelBudgetLock()`, so settings writes and training reservations are
 * serialized with a running Build evaluation and fenced by this transaction. Runtime
 * deletion records use it only to detect that evaluation and defer their cleanup.
 * The lock never waits, so callers holding row locks cannot join a lock cycle.
 */
export async function tryLockDecisionModelBudget(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  repositoryId: string,
): Promise<boolean> {
  const [result] = await database.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_xact_lock(1919242349, hashtext((${repositoryId}::uuid)::text)) AS locked
  `
  return result?.locked === true
}
