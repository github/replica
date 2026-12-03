import pg from "pg"

import { logger } from "../../../integrations/pino/index.ts"
import { reorderedMigrations } from "./constants.ts"

// Databases that applied migrations before #466 record them under their old folder names.
export async function renameReorderedMigrations(databaseUrl: string) {
  const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5_000 })
  try {
    await client.connect()
    await client.query("BEGIN")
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
      applied: boolean
    }>(
      `SELECT migration_name, checksum,
              finished_at IS NOT NULL AND rolled_back_at IS NULL AS applied
         FROM public._prisma_migrations
        WHERE migration_name = ANY($1)
          FOR UPDATE`,
      [reorderedMigrations.flatMap(({ from, to }) => [from, to])],
    )
    const renames: { from: string; to: string }[] = []
    const conflicts: string[] = []
    let current = 0
    for (const { from, to, checksum } of reorderedMigrations) {
      const previous = rows.filter(({ migration_name }) => migration_name === from)
      const renamed = rows.some(({ migration_name }) => migration_name === to)
      if (!previous.length) {
        if (renamed) current++
      } else if (
        !renamed &&
        previous.length === 1 &&
        previous[0]!.applied &&
        previous[0]!.checksum === checksum
      ) {
        renames.push({ from, to })
      } else {
        conflicts.push(from)
      }
    }
    if (conflicts.length) {
      logger.error(
        { migrations: conflicts },
        "Hub setup stopped before renaming migration history; these records are failed, rolled back, changed, or duplicated",
      )
      throw new Error("Migration history has records that cannot be renamed safely.")
    }
    for (const { from, to } of renames) {
      await client.query(
        "UPDATE public._prisma_migrations SET migration_name = $2 WHERE migration_name = $1",
        [from, to],
      )
    }
    await client.query("COMMIT")
    return { renamed: renames.length, current }
  } finally {
    await client.end()
  }
}
