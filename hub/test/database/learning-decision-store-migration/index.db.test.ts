import { randomBytes, randomUUID } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import pg from "pg"
import { describe, expect, it } from "vitest"

const baseMigration = "20261220160000_add_decision_review_snapshot"

describe("learning decision store migration", () => {
  it("preserves pending decisions without guessing the identity of an older Solo checkout", async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!)
    const admin = new pg.Client({ connectionString: url.toString() })
    const name = `replica_decision_store_upgrade_${randomBytes(8).toString("hex")}`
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
        const user = randomUUID()
        const membership = randomUUID()
        await database.query("INSERT INTO users (id) VALUES ($1)", [user])
        await database.query("INSERT INTO memberships (id, user_id) VALUES ($1, $2)", [
          membership,
          user,
        ])
        for (const [label, githubId] of [
          ["hosted", 123],
          ["solo", null],
        ] as const) {
          const repository = randomUUID()
          await database.query(
            "INSERT INTO repositories (id, name_with_owner, github_repository_id, default_branch, local_path) VALUES ($1,$2,$3,'main',$4)",
            [repository, `team/${label}`, githubId, githubId ? null : "/checkouts/solo"],
          )
          await database.query(
            "INSERT INTO learning_decision_operations (id, repository_id, actor_membership_id, learning_id, decision) VALUES ($1,$2,$3,$4,'accept')",
            [randomUUID(), repository, membership, label],
          )
        }
        await database.query(
          await readFile(
            join(root, "20261220170000_pin_learning_decision_store/migration.sql"),
            "utf8",
          ),
        )
        const { rows } = await database.query(
          "SELECT learning_id, repository_scope, solo_store_key FROM learning_decision_operations ORDER BY learning_id",
        )
        expect(rows).toEqual([
          {
            learning_id: "hosted",
            repository_scope: "github.com/repositories/123",
            solo_store_key: null,
          },
          { learning_id: "solo", repository_scope: null, solo_store_key: null },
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
