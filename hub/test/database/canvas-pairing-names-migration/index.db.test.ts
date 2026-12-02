import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { describe, expect, it } from "vitest"

const baseMigration = "20261202182000_webhook_redelivery_reservations"

describe("canvas pairing names migration", () => {
  it("keeps pending pairings bound to their repository name and requires a repository once approved", async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const admin = new pg.Client({ connectionString: url.toString() })
    const name = `replica_canvas_pairing_upgrade_${randomBytes(8).toString("hex")}`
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
        const pairingId = randomUUID()
        await database.query(
          "INSERT INTO repositories (id, name_with_owner, default_branch) VALUES ($1,'team/design','main')",
          [repositoryId],
        )
        await database.query(
          `INSERT INTO canvas_pairings (id, repository_id, user_code, device_digest, expires_at)
           VALUES ($1, $2, 'ABCDEFGHJK', $3, now() + interval '10 minutes')`,
          [pairingId, repositoryId, "d".repeat(64)],
        )

        await database.query(
          await readFile(
            join(root, "20261202183000_canvas_pairing_names_and_refresh_rotation/migration.sql"),
            "utf8",
          ),
        )

        const { rows } = await database.query(
          "SELECT repository_id, repository_name FROM canvas_pairings WHERE id = $1",
          [pairingId],
        )
        expect(rows).toEqual([{ repository_id: repositoryId, repository_name: "team/design" }])
        await database.query(
          `INSERT INTO canvas_pairings (id, repository_name, user_code, device_digest, expires_at)
           VALUES (gen_random_uuid(), 'private/untracked', 'LMNPQRSTUV', $1, now())`,
          ["e".repeat(64)],
        )
        await expect(
          database.query(
            `INSERT INTO canvas_pairings
               (id, repository_name, user_code, device_digest, expires_at, approved_at)
             VALUES (gen_random_uuid(), 'private/untracked', 'WXYZ234567', $1, now(), now())`,
            ["f".repeat(64)],
          ),
        ).rejects.toMatchObject({ constraint: "canvas_pairings_approved_repository_check" })
      } finally {
        await database.end()
        await admin.query(`DROP DATABASE ${pg.escapeIdentifier(name)} WITH (FORCE)`)
      }
    } finally {
      await admin.end()
    }
  }, 120_000)
})
