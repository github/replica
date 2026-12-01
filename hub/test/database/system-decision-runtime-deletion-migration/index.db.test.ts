import { execFile } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import pg from "pg"
import { describe, expect, it } from "vitest"

const timeoutMs = 180_000
// Last migration at the exact base, e06af5a7ac9ec7322ca46a1333a14b4c0b67b46b.
const baseMigration = "20261228090000_learning_update_decisions"

describe("system decision runtime deletion migration", () => {
  it(
    "preserves member requests and permits truthful system attribution",
    async () => {
      const adminUrl = process.env.TEST_DATABASE_URL
      if (!adminUrl) throw new Error("TEST_DATABASE_URL is required.")
      const name = `replica_system_deletion_upgrade_${randomBytes(8).toString("hex")}`
      const admin = new pg.Client({ connectionString: adminUrl })
      await admin.connect()
      let created = false
      try {
        await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`)
        created = true
        const databaseUrl = new URL(adminUrl)
        databaseUrl.pathname = name
        const database = new pg.Client({ connectionString: databaseUrl.toString() })
        try {
          await database.connect()
          const hubRoot = fileURLToPath(new URL("../../../", import.meta.url))
          const migrations = join(hubRoot, "schema/migrations")
          const base = (await readdir(migrations, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory() && entry.name <= baseMigration)
            .map(({ name }) => name)
            .sort()
          expect(base.at(-1)).toBe(baseMigration)
          for (const migrationName of base) {
            const sql = await readFile(join(migrations, migrationName, "migration.sql"), "utf8")
            if (migrationName === "20261104190000_entra_oidc_authentication") {
              const statements = sql.split("\n")
              await database.query(statements.slice(0, 2).join("\n"))
              await database.query(statements.slice(2).join("\n"))
            } else {
              await database.query(sql)
            }
          }
          const repositoryId = randomUUID()
          const userId = randomUUID()
          const membershipId = randomUUID()
          const deletionId = randomUUID()
          await database.query(
            "INSERT INTO repositories (id, name_with_owner, default_branch) VALUES ($1, 'team/privacy', 'main')",
            [repositoryId],
          )
          await database.query("INSERT INTO users (id) VALUES ($1)", [userId])
          await database.query("INSERT INTO memberships (id, user_id) VALUES ($1, $2)", [
            membershipId,
            userId,
          ])
          const insert = `INSERT INTO decision_runtime_deletions
          (id, repository_id, requested_by_membership_id, idempotency_key, grant_id, reason)
          VALUES ($1, $2, $3, $4, 'grant-1', 'Training consent was withdrawn.')`
          await database.query(insert, [deletionId, repositoryId, membershipId, "member"])
          const select = `SELECT deletion.*, membership.user_id FROM decision_runtime_deletions deletion
          JOIN memberships membership ON membership.id = deletion.requested_by_membership_id
          WHERE deletion.id = $1`
          const before = (await database.query(select, [deletionId])).rows
          expect(before).toHaveLength(1)
          await expect(
            database.query(insert, [randomUUID(), repositoryId, null, "before-upgrade"]),
          ).rejects.toMatchObject({ code: "23502" })

          const run = promisify(execFile)
          const cli = join(hubRoot, "node_modules/prisma/build/index.js")
          const options = {
            cwd: hubRoot,
            env: { ...process.env, DATABASE_URL: databaseUrl.toString() },
            timeout: timeoutMs,
          }
          for (const migrationName of base) {
            await run(
              process.execPath,
              [
                cli,
                "migrate",
                "resolve",
                "--applied",
                migrationName,
                "--config",
                "prisma7.config.ts",
              ],
              options,
            )
          }
          await run(
            process.execPath,
            [cli, "migrate", "deploy", "--config", "prisma7.config.ts"],
            options,
          )

          expect((await database.query(select, [deletionId])).rows).toEqual(before)
          const systemId = randomUUID()
          await database.query(insert, [systemId, repositoryId, null, "system"])
          expect(
            (
              await database.query(
                "SELECT requested_by_membership_id, grant_id FROM decision_runtime_deletions WHERE id = $1",
                [systemId],
              )
            ).rows,
          ).toEqual([{ requested_by_membership_id: null, grant_id: "grant-1" }])
          await expect(
            database.query(insert, [randomUUID(), repositoryId, randomUUID(), "missing-member"]),
          ).rejects.toMatchObject({ code: "23503" })
        } finally {
          await database.end()
        }
      } finally {
        try {
          if (created) await admin.query(`DROP DATABASE ${pg.escapeIdentifier(name)} WITH (FORCE)`)
        } finally {
          await admin.end()
        }
      }
    },
    timeoutMs,
  )
})
