import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { describe, expect, it } from "vitest"

const baseMigration = "20261224120000_repository_learning_settings"

describe("learning activity days migration", () => {
  it("groups earlier finished runs by UTC day, including runs without review comments", async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const admin = new pg.Client({ connectionString: url.toString() })
    const name = `replica_activity_days_upgrade_${randomBytes(8).toString("hex")}`
    await admin.connect()
    try {
      await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`)
      url.pathname = name
      const database = new pg.Client({ connectionString: url.toString() })
      try {
        await database.connect()
        const root = fileURLToPath(new URL("../../../schema/migrations/", import.meta.url))
        const base = (await readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && entry.name <= baseMigration)
          .map(({ name }) => name)
          .sort()
        expect(base.at(-1)).toBe(baseMigration)
        for (const migration of base) {
          const sql = await readFile(join(root, migration, "migration.sql"), "utf8")
          if (migration === "20261104190000_entra_oidc_authentication") {
            const lines = sql.split("\n")
            await database.query(lines.slice(0, 2).join("\n"))
            await database.query(lines.slice(2).join("\n"))
          } else await database.query(sql)
        }
        await database.query("SET TIME ZONE 'Asia/Tokyo'")
        const repositoryId = randomUUID()
        await database.query(
          "INSERT INTO repositories (id, name_with_owner, default_branch) VALUES ($1,'team/design','main')",
          [repositoryId],
        )
        await database.query(
          `INSERT INTO learning_runs (
             id, repository_id, state, review_comments_due, comments_considered, comments_labeled,
             suggestions, started_at, created_at, finished_at, failure_code, failure_summary
           ) VALUES
             (gen_random_uuid(), $1, 'SUCCEEDED', true, 4, 2, 1, '2026-12-01T23:30:00Z',
              '2026-12-01T23:00:00Z', '2026-12-02T00:10:00Z', NULL, NULL),
             (gen_random_uuid(), $1, 'SUCCEEDED', false, 0, 0, 2, '2026-12-01T09:00:00Z',
              '2026-12-01T09:00:00Z', '2026-12-01T09:10:00Z', NULL, NULL),
             (gen_random_uuid(), $1, 'FAILED', true, 0, 0, 0, NULL,
              '2026-12-01T23:50:00Z', '2026-12-02T00:10:00Z', 'enqueue_failed', 'Not queued.'),
             (gen_random_uuid(), $1, 'RUNNING', true, 9, 9, 9, '2026-12-01T12:00:00Z',
              '2026-12-01T12:00:00Z', NULL, NULL, NULL)`,
          [repositoryId],
        )

        await database.query(
          await readFile(join(root, "20261224130000_learning_activity_days/migration.sql"), "utf8"),
        )

        const { rows } = await database.query(
          `SELECT date::text, runs, comments_analyzed, comments_tagged, suggestions
           FROM learning_activity_days WHERE repository_id = $1`,
          [repositoryId],
        )
        expect(rows).toEqual([
          { date: "2026-12-01", runs: 3, comments_analyzed: 4, comments_tagged: 2, suggestions: 3 },
        ])
      } finally {
        await database.end()
        await admin.query(`DROP DATABASE ${pg.escapeIdentifier(name)} WITH (FORCE)`)
      }
    } finally {
      await admin.end()
    }
  }, 120_000)
})
