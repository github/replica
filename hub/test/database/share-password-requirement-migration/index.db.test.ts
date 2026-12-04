import { randomUUID } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import pg from "pg"
import { expect, it } from "vitest"

const migrationPath = new URL("../../../schema/migrations/", import.meta.url)
const requirementMigration = "20261203204424_optional_share_passwords"

function readMigration(name: string) {
  return readFile(new URL(`${name}/migration.sql`, migrationPath), "utf8")
}

it("requires public link passwords after upgrading, without changing existing links", async () => {
  const adminUrl = process.env.TEST_DATABASE_URL!
  const name = `replica_share_password_upgrade_${randomUUID().replaceAll("-", "")}`
  const databaseName = pg.escapeIdentifier(name)
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query(`CREATE DATABASE ${databaseName}`)
    try {
      const databaseUrl = new URL(adminUrl)
      databaseUrl.pathname = name
      const database = new pg.Client({ connectionString: databaseUrl.toString() })
      await database.connect()
      try {
        const base = (await readdir(migrationPath, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory() && entry.name < requirementMigration)
          .map(({ name }) => name)
          .sort()
        for (const migrationName of base) {
          const migration = await readMigration(migrationName)
          if (migrationName === "20261104190000_entra_oidc_authentication") {
            const statements = migration.split("\n")
            await database.query(statements.slice(0, 2).join("\n"))
            await database.query(statements.slice(2).join("\n"))
          } else {
            await database.query(migration)
          }
        }

        const [repositoryId, prototypeId, buildId, userId, identityId, settingId] = Array.from(
          { length: 6 },
          () => randomUUID(),
        )
        await database.query(
          `INSERT INTO repositories (id, name_with_owner, default_branch, github_repository_id)
           VALUES ($1, 'octo/designs', 'main', 901)`,
          [repositoryId],
        )
        await database.query(
          `INSERT INTO prototypes (id, repository_id, branch_name) VALUES ($1, $2, 'proto/checkout')`,
          [prototypeId, repositoryId],
        )
        await database.query(
          `INSERT INTO builds (id, prototype_id, state, number) VALUES ($1, $2, 'successful', 1)`,
          [buildId, prototypeId],
        )
        await database.query(`INSERT INTO users (id) VALUES ($1)`, [userId])
        await database.query(
          `INSERT INTO external_identities (id, user_id, provider, issuer, subject)
           VALUES ($1, $2, 'github', 'https://github.com', '51')`,
          [identityId, userId],
        )
        await database.query(
          `INSERT INTO sharing_settings (id, key, public_sharing_enabled, revision)
           VALUES ($1, 'hosted-public-sharing', true, 4)`,
          [settingId],
        )
        const passwordHash = { algorithm: "scrypt", salt: "salt", hash: "hash" }
        const links = [
          { id: randomUUID(), passwordHash: null },
          { id: randomUUID(), passwordHash: JSON.stringify(passwordHash) },
        ]
        for (const link of links) {
          await database.query(
            `INSERT INTO share_links
               (id, prototype_id, build_id, created_by_id, created_by_external_identity_id,
                public_id, label, created_by_login, expires_at, backend, export_state,
                password_hash, policy_revision, written_policy_revision)
             VALUES ($1, $2, $3, $4, $5, $6, 'Review', 'octocat', now() + interval '1 day',
                     'export', 'active', $7, 2, 2)`,
            [link.id, prototypeId, buildId, userId, identityId, randomUUID(), link.passwordHash],
          )
        }

        await database.query(await readMigration(requirementMigration))

        const setting = await database.query(
          `SELECT public_sharing_enabled, optional_share_passwords, revision
           FROM sharing_settings WHERE id = $1`,
          [settingId],
        )
        expect(setting.rows).toEqual([
          { public_sharing_enabled: true, optional_share_passwords: false, revision: 4 },
        ])
        const upgraded = await database.query(
          `SELECT id, password_hash, policy_revision, written_policy_revision
           FROM share_links ORDER BY password_hash IS NULL DESC`,
        )
        expect(upgraded.rows).toEqual([
          {
            id: links[0]!.id,
            password_hash: null,
            policy_revision: 2,
            written_policy_revision: 2,
          },
          {
            id: links[1]!.id,
            password_hash: passwordHash,
            policy_revision: 2,
            written_policy_revision: 2,
          },
        ])
      } finally {
        await database.end()
      }
    } finally {
      await admin.query(`DROP DATABASE ${databaseName} WITH (FORCE)`)
    }
  } finally {
    await admin.end()
  }
}, 30_000)
