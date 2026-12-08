import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { describe, expect, it } from "vitest"

const baseMigration = "20261203204424_optional_share_passwords"

describe("prototype start page import migration", () => {
  it("marks only existing saved start pages as set in Hub", async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const admin = new pg.Client({ connectionString: url.toString() })
    const name = `replica_start_page_import_upgrade_${randomBytes(8).toString("hex")}`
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
        const repositoryId = randomUUID()
        const saved = randomUUID()
        const unset = randomUUID()
        await database.query(
          "INSERT INTO repositories (id, name_with_owner, default_branch) VALUES ($1,'team/design','main')",
          [repositoryId],
        )
        await database.query(
          `INSERT INTO prototypes (id, repository_id, branch_name, start_page, updated_at)
           VALUES ($1, $3, 'proto/saved', '/settings', '2026-11-01T12:34:56.789Z'),
                  ($2, $3, 'proto/unset', NULL, '2026-11-02T00:00:00Z')`,
          [saved, unset, repositoryId],
        )

        await database.query(
          await readFile(
            join(root, "20261207231000_prototype_start_page_import/migration.sql"),
            "utf8",
          ),
        )

        const { rows } = await database.query<{
          id: string
          start_page: string | null
          start_page_set_at: Date | null
        }>("SELECT id, start_page, start_page_set_at FROM prototypes ORDER BY branch_name")
        expect(rows).toEqual([
          {
            id: saved,
            start_page: "/settings",
            start_page_set_at: new Date("2026-11-01T12:34:56.789Z"),
          },
          { id: unset, start_page: null, start_page_set_at: null },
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
