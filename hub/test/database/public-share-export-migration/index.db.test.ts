import { randomUUID } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import pg from "pg"
import { expect, it } from "vitest"

const migrationPath = new URL("../../../schema/migrations/", import.meta.url)
const baseMigration = "20261201181000_inbox_unread_lookup"
const exportMigration = "20261201182500_public_share_exports"

function readMigration(name: string) {
  return readFile(new URL(`${name}/migration.sql`, migrationPath), "utf8")
}

it("keeps existing hosted links on the legacy backend when adding public share exports", async () => {
  const adminUrl = process.env.TEST_DATABASE_URL!
  const name = `replica_share_export_upgrade_${randomUUID().replaceAll("-", "")}`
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
          .filter((entry) => entry.isDirectory() && entry.name <= baseMigration)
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

        const [repositoryId, prototypeId, buildId, userId, identityId, linkId, publicId] =
          Array.from({ length: 7 }, () => randomUUID())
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
          `INSERT INTO share_links
             (id, prototype_id, build_id, created_by_id, created_by_external_identity_id, public_id,
              label, created_by_login, expires_at, revoked_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'Review', 'octocat', now() + interval '1 day', now())`,
          [linkId, prototypeId, buildId, userId, identityId, publicId],
        )

        await database.query(await readMigration(exportMigration))

        const link = await database.query(
          `SELECT public_id, revoked_at IS NOT NULL AS revoked, backend, export_state,
                  password_hash, policy_revision, written_policy_revision, files_deleted_at
           FROM share_links WHERE id = $1`,
          [linkId],
        )
        expect(link.rows).toEqual([
          {
            public_id: publicId,
            revoked: true,
            backend: "legacy",
            export_state: null,
            password_hash: null,
            policy_revision: 0,
            written_policy_revision: null,
            files_deleted_at: null,
          },
        ])
        await expect(
          database.query(`UPDATE share_links SET export_state = 'revoking' WHERE id = $1`, [
            linkId,
          ]),
        ).rejects.toThrow(/share_links_backend_check/)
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
