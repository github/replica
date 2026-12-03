import type pg from "pg"

import { logger } from "../../../integrations/pino/index.ts"
import { reorderedMigrations } from "./constants.ts"

const recoveryMessage =
  "Hub setup stopped before changing migration history; nothing was renamed and no migrations were applied. Follow the migration history recovery steps in hub/docs/database.md"

// Databases that applied migrations before #466 record them under their old folder names. Run
// this on the setup lock connection so the rename cannot commit after the lock is lost.
export async function renameReorderedMigrations({
  client,
  signal,
}: {
  client: pg.Client
  signal: AbortSignal
}) {
  await client.query("BEGIN")
  try {
    // Bound row-lock waits so an aborted setup cannot stay blocked inside this transaction.
    await client.query("SET LOCAL lock_timeout = '5s'")
    const ledger = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists",
    )
    if (!ledger.rows[0]!.exists) {
      await client.query("ROLLBACK")
      return { renamed: 0, current: 0 }
    }
    const { rows } = await client.query<{
      migration_name: string
      checksum: string
      finished: boolean
      rolled_back: boolean
    }>(
      `SELECT migration_name, checksum, finished_at IS NOT NULL AS finished,
              rolled_back_at IS NOT NULL AS rolled_back
         FROM public._prisma_migrations
        WHERE migration_name = ANY($1)
          FOR UPDATE`,
      [reorderedMigrations.flatMap(({ from, to }) => [from, to])],
    )
    signal.throwIfAborted()
    const renames: { from: string; to: string }[] = []
    const conflicts: string[] = []
    let current = 0
    for (const { from, to, checksum, crlfChecksum } of reorderedMigrations) {
      function applied(record: (typeof rows)[number]) {
        return (
          record.finished &&
          !record.rolled_back &&
          (record.checksum === checksum || record.checksum === crlfChecksum)
        )
      }
      const previous = rows.filter(({ migration_name }) => migration_name === from)
      // `prisma migrate resolve --rolled-back` marks a failed attempt as not applied.
      const renamed = rows.filter(
        ({ migration_name, rolled_back }) => migration_name === to && !rolled_back,
      )
      if (previous.length > 1 || !previous.every(applied) || !renamed.every(applied)) {
        conflicts.push(from)
      } else if (renamed.length) {
        current++
      } else if (previous.length) {
        renames.push({ from, to })
      }
    }
    if (conflicts.length) {
      logger.error({ migrations: conflicts }, recoveryMessage)
      throw new Error(recoveryMessage)
    }
    for (const { from, to } of renames) {
      await client.query(
        "UPDATE public._prisma_migrations SET migration_name = $2 WHERE migration_name = $1",
        [from, to],
      )
    }
    signal.throwIfAborted()
    await client.query("COMMIT")
    return { renamed: renames.length, current }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  }
}
