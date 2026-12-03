import { execFile } from "node:child_process"
import { randomBytes } from "node:crypto"
import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import pg from "pg"
import { describe, expect, it, vi } from "vitest"

import { logger } from "../../../integrations/pino"
import { renameReorderedMigrations } from "."
import { reorderedMigrations } from "./constants"

vi.mock("../../../integrations/pino", () => ({ logger: { error: vi.fn() } }))

const hubRoot = fileURLToPath(new URL("../../../../", import.meta.url))
const migrationsRoot = join(hubRoot, "schema/migrations")
// The newest migration that existed before #466 renamed the history.
const lastLegacyMigration = "20261201192000_learning_update_decisions"

async function withDatabase(run: (url: string, client: pg.Client) => Promise<void>) {
  const url = new URL(process.env.TEST_DATABASE_URL!)
  const admin = new pg.Client({ connectionString: url.toString() })
  const name = `replica_migration_history_${randomBytes(8).toString("hex")}`
  await admin.connect()
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`)
    url.pathname = name
    const client = new pg.Client({ connectionString: url.toString() })
    try {
      await client.connect()
      await run(url.toString(), client)
    } finally {
      await client.end()
      await admin.query(`DROP DATABASE ${pg.escapeIdentifier(name)} WITH (FORCE)`)
    }
  } finally {
    await admin.end()
  }
}

async function deployMigrations(databaseUrl: string, migrationsPath = migrationsRoot) {
  const directory = await mkdtemp(join(tmpdir(), "replica-migration-history-"))
  try {
    const config = join(directory, "prisma.config.mjs")
    await writeFile(
      config,
      `export default ${JSON.stringify({
        schema: join(hubRoot, "schema"),
        migrations: { path: migrationsPath },
        datasource: { url: databaseUrl },
      })}\n`,
    )
    await promisify(execFile)(
      process.execPath,
      [
        join(hubRoot, "node_modules/prisma/build/index.js"),
        "migrate",
        "deploy",
        "--config",
        config,
      ],
      { cwd: hubRoot, timeout: 60_000 },
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function createLegacyMigrations() {
  const directory = await mkdtemp(join(tmpdir(), "replica-legacy-migrations-"))
  const legacyNames = new Map<string, string>(reorderedMigrations.map(({ from, to }) => [to, from]))
  for (const entry of await readdir(migrationsRoot, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name > lastLegacyMigration) continue
    await cp(
      join(migrationsRoot, entry.name),
      join(directory, legacyNames.get(entry.name) ?? entry.name),
      { recursive: true },
    )
  }
  return directory
}

async function readLedger(client: pg.Client) {
  const { rows } = await client.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations ORDER BY migration_name",
  )
  return rows.map(({ migration_name }) => migration_name)
}

describe("renameReorderedMigrations()", () => {
  it("renames history applied before #466 so deploy applies only newer migrations", async () => {
    await withDatabase(async (databaseUrl, client) => {
      const legacyMigrations = await createLegacyMigrations()
      try {
        await deployMigrations(databaseUrl, legacyMigrations)
      } finally {
        await rm(legacyMigrations, { recursive: true, force: true })
      }
      const legacyLedger = await readLedger(client)

      await expect(renameReorderedMigrations(databaseUrl)).resolves.toEqual({
        renamed: 42,
        current: 0,
      })
      await deployMigrations(databaseUrl)

      const ledger = await readLedger(client)
      const migrations = (await readdir(migrationsRoot, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => name)
        .sort()
      expect(ledger).toEqual(migrations)
      const renamed = new Map<string, string>(reorderedMigrations.map(({ from, to }) => [from, to]))
      const upgradedLedger = legacyLedger.map((name) => renamed.get(name) ?? name).sort()
      expect(upgradedLedger).toEqual(migrations.filter((name) => name <= lastLegacyMigration))
      expect(ledger.filter((name) => !upgradedLedger.includes(name))).toEqual(
        migrations.filter((name) => name > lastLegacyMigration),
      )
      await expect(renameReorderedMigrations(databaseUrl)).resolves.toEqual({
        renamed: 0,
        current: 43,
      })
    })
  }, 180_000)

  it("leaves databases without migration history unchanged", async () => {
    await withDatabase(async (databaseUrl, client) => {
      await expect(renameReorderedMigrations(databaseUrl)).resolves.toEqual({
        renamed: 0,
        current: 0,
      })
      const { rows } = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists",
      )
      expect(rows[0]!.exists).toBe(false)
    })
  })

  it("accepts databases installed with the current migration names", async () => {
    await expect(renameReorderedMigrations(process.env.DATABASE_URL!)).resolves.toEqual({
      renamed: 0,
      current: 43,
    })
  })

  const [valid, ambiguous] = reorderedMigrations
  it.each([
    { history: "a changed checksum", checksum: "0".repeat(64), status: "finished", renamed: false },
    { history: "a failed record", checksum: ambiguous.checksum, status: "failed", renamed: false },
    {
      history: "a rolled-back record",
      checksum: ambiguous.checksum,
      status: "rolled back",
      renamed: false,
    },
    { history: "both names", checksum: ambiguous.checksum, status: "finished", renamed: true },
  ])("stops without renaming anything when history has $history", async (record) => {
    await withDatabase(async (databaseUrl, client) => {
      await client.query(
        `CREATE TABLE _prisma_migrations (
           id VARCHAR(36) PRIMARY KEY,
           checksum VARCHAR(64) NOT NULL,
           finished_at TIMESTAMPTZ,
           migration_name VARCHAR(255) NOT NULL,
           logs TEXT,
           rolled_back_at TIMESTAMPTZ,
           started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
           applied_steps_count INTEGER NOT NULL DEFAULT 0
         )`,
      )
      const rows = [
        [valid.from, valid.checksum, "finished"],
        [ambiguous.from, record.checksum, record.status],
        ...(record.renamed ? [[ambiguous.to, ambiguous.checksum, "finished"]] : []),
      ]
      for (const [name, checksum, status] of rows) {
        await client.query(
          `INSERT INTO _prisma_migrations (id, checksum, finished_at, rolled_back_at, migration_name)
           VALUES (gen_random_uuid(), $1, CASE WHEN $2 <> 'failed' THEN now() END,
                   CASE WHEN $2 = 'rolled back' THEN now() END, $3)`,
          [checksum, status, name],
        )
      }
      const before = await readLedger(client)

      await expect(renameReorderedMigrations(databaseUrl)).rejects.toThrow(
        "Migration history has records that cannot be renamed safely.",
      )

      expect(await readLedger(client)).toEqual(before)
      expect(logger.error).toHaveBeenCalledWith(
        { migrations: [ambiguous.from] },
        expect.any(String),
      )
    })
  })
})
