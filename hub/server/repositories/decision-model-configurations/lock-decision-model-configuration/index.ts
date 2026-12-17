import type { Prisma } from "../../../generated/prisma/client.ts"

/**
 * Locks the repository's decision-model configuration row for the current transaction.
 * Prisma cannot express row locks. Runtime deletion records take the update lock before
 * they are written, and authorized runtime dispatch takes the share lock before its final
 * revocation check, so a dispatch either sees a committed deletion or sends before it.
 */
export async function lockDecisionModelConfiguration(
  database: Pick<Prisma.TransactionClient, "$queryRaw">,
  repositoryId: string,
  mode: "share" | "update",
): Promise<void> {
  if (mode === "share") {
    await database.$queryRaw`
      SELECT id
      FROM decision_model_configurations
      WHERE repository_id = ${repositoryId}::uuid
      FOR SHARE
    `
    return
  }
  await database.$queryRaw`
    SELECT id
    FROM decision_model_configurations
    WHERE repository_id = ${repositoryId}::uuid
    FOR UPDATE
  `
}
