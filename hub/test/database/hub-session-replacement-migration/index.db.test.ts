import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { describe, expect, it } from "vitest"

const baseMigration = "20261202183000_canvas_pairing_names_and_refresh_rotation"
const replacementMigration = "20261202190000_hub_session_replacement"

describe("Hub session replacement migration", () => {
  it("keeps existing sessions and records replacements between them", async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const admin = new pg.Client({ connectionString: url.toString() })
    const name = `replica_session_replacement_upgrade_${randomBytes(8).toString("hex")}`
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
        const userId = randomUUID()
        const membershipId = randomUUID()
        const [endedId, previousId, signInId] = [randomUUID(), randomUUID(), randomUUID()]
        await database.query("INSERT INTO users (id) VALUES ($1)", [userId])
        await database.query("INSERT INTO memberships (id, user_id) VALUES ($1, $2)", [
          membershipId,
          userId,
        ])
        await database.query(
          `INSERT INTO hub_sessions
             (id, membership_id, digest, revocation_revision, expires_at, ended_at)
           VALUES ($1, $4, $5, 0, now() + interval '1 hour', now()),
                  ($2, $4, $6, 0, now() + interval '1 hour', null),
                  ($3, $4, $7, 0, now() + interval '1 hour', null)`,
          [
            endedId,
            previousId,
            signInId,
            membershipId,
            "a".repeat(64),
            "b".repeat(64),
            "c".repeat(64),
          ],
        )

        await database.query(
          await readFile(join(root, replacementMigration, "migration.sql"), "utf8"),
        )

        const { rows: sessions } = await database.query<{ id: string; ended: boolean }>(
          "SELECT id, ended_at IS NOT NULL AS ended FROM hub_sessions ORDER BY digest",
        )
        expect(sessions).toEqual([
          { id: endedId, ended: true },
          { id: previousId, ended: false },
          { id: signInId, ended: false },
        ])
        function replace(sessionId: string) {
          return database.query(
            `INSERT INTO hub_session_replacements
               (id, previous_session_id, session_id, root_session_id)
             VALUES (gen_random_uuid(), $1, $2, $1)`,
            [previousId, sessionId],
          )
        }
        await replace(signInId)
        await expect(replace(signInId)).rejects.toMatchObject({
          constraint: "hub_session_replacements_previous_session_id_session_id_key",
        })
        await expect(replace(randomUUID())).rejects.toMatchObject({
          constraint: "hub_session_replacements_session_id_fkey",
        })
      } finally {
        await database.end()
        await admin.query(`DROP DATABASE ${pg.escapeIdentifier(name)} WITH (FORCE)`)
      }
    } finally {
      await admin.end()
    }
  }, 120_000)
})
