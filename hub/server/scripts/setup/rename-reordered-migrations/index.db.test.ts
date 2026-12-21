import { execFile } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import pg from "pg"
import { describe, expect, it, vi } from "vitest"

import { logger } from "../../../integrations/pino"
import { waitForBlockedQuery } from "../../../../test/database/wait-for-blocked-query"
import { renameReorderedMigrations } from "."
import { reorderedMigrations } from "./constants"

vi.mock("../../../integrations/pino", () => ({ logger: { error: vi.fn() } }))

const hubRoot = fileURLToPath(new URL("../../../../", import.meta.url))
const migrationsRoot = join(hubRoot, "schema/migrations")
// Every migration folder and migration.sql SHA-256 in the parent of #466's merge commit.
const preReorderHistory = `
20261029203000_identity_foundation 55a9214c380fa39a8ac6006ec2bf0ea88fec23158b59df0108583134271a7f6d
20261030170000_authentication_proof 668eca0a7a8abc9b59e8879077ba7623b02b47afc66a41c41f9d1350b11a32bb
20261102130000_hub_admission_sessions 9006924b185c5e8acd177c696eaf3ecea013610aa11aef5d2d142f3b54ca3c39
20261104190000_entra_oidc_authentication ecfeaf5a42ced94c75f7c3d9055f63f11ad5ef09c801091a8f4d4803b993620d
20261109130000_administrator_management_assignment_source 229b1fac85cdd746d33a799f4c74f6fd17967e081cbc28587a2448811c9e0663
20261109130100_administrator_management_authority b54699b8c266c63fdee6e82a5ca52a1e32102baf8d9ec856435e822531cf713c
20261109150000_administrator_authorization_purpose 0c5e486c93135c77d06e3e52a48035850790ed9f2c3067a7f8e9231d8ce93609
20261109160000_administrator_authorization_api cfdb4a88b160df4e470bed499906f29ddaff0a4a5d288eeec0b621b9b11283cd
20261110170000_security_audit_read_index de1ebac74a34e151fa092ae3c928817c83f03609581543e2255a2ee2c5558e3d
20261110170013_prototype_index bde5a0f5ba9005a925b9df101f88012f94018d9fea4a0110a11a0806e88cc943
20261110190000_prototype_build_status bc4a4d4e14730180e52cf58469701d458cfb0056e867cf8275b4f447e10c1f82
20261110220000_copilot_connection_foundation dd20ca9d8c45a80ef968ae5af2c89391d82a06e1706cb3e3f763ab67ff30a081
20261112165900_add_end_all_hub_sessions_operation b01a6138db6f6077be080de0b11c85d5c28c4b3f9a7bd7ebc647cbab030e2e49
20261112170000_copilot_connection 8a780321ee1b1367bca7403ea49b1896d7384c0c3338a72b74123c934dd44bd8
20261112170000_end_all_hub_sessions 1f6920058d53dc1c04537fae55b1f695a3bd8473c1c424de9a8d6deec56135ac
20261112170100_copilot_connection_state c815860fb7e507fadc8d52d44d40f0d5536b69d277b6af4be140da6266f4d28a
20261112190000_build_detail_metadata d3dd3595f91a8eff3aee0935800afc2c38fba876f27732ef1e722bd4bd9002ab
20261113170000_review_comment_backend 31f229e7c576efc966de5130b331f8bddf70272dc3bc081719a3542011b808d6
20261113190000_learning_run_foundation 8d71dca17cb337fdcf9ce9da4d661d60b2bce45eddcab2359eac7a5cb8899855
20261114150000_prototype_metadata 64fb76caa472543f846bc4120ace2e7079fe7a484a85a78348e9405e272b0076
20261201120000_repository_access_grants abb0c06506233283e6e5762a5d5bdc4661d684a8a68809e5cf13b41635231274
20261201140000_prototype_introductions 7693f3fd28eb4c4ab2736d8296f4052ffa29ad8e1b564e8d2cab0204db13995c
20261201150000_github_webhook_deliveries a48935376c340f1cdb8e332622ed7a43be94e87baa3b254d5dc198afe6d98d24
20261202120000_github_scoping_activation 33a3e67d205b3e5ad672988d90e464fe6bdcce22795dfc15a6f2c3aa0836b5d9
20261202120000_local_build_pipeline 57d8bd01562c31399d62190b69d4c4581a685bc076cdaf45e90a2a1aa2a86508
20261203120000_local_build_sharing a42fc78fc009f238f34693bd78b4e6af46b71a18462286fd105987e73d36656b
20261203130000_local_build_leases 4306cf67a27a24d85d6f3e9e2b6efa10d635a61015d2ec38b783d52a826fa3ef
20261203131000_add_user_welcome_preference b7aec968c4f813f519f729a8b3c1ea7a097c2662b741b4448a08878e7e8572e6
20261203132000_repository_security_audit c0c440e32e75056a79be7b9c7eb5e22e4f779102abf6de00bcb07d320d5d6827
20261203133000_repository_analytics eb5839fbd32c732dab671941dd68d6a59d3a7c523157477aa077908a4061fde2
20261203133100_analytics_destination_authorization 7acc218119b912708f2bd6fb2b1fec387df7bb2d242c9fc570986b86710fae09
20261203140000_decision_model_control_plane 10c965acf490d990da2b7d5eac4f1cf91f02020bc80e3d7c87f0d252f77e5317
20261203140000_learning_review_activity_snapshots b3868252cbe5039238549658ed088482221d32db758b4bc897dd4a90e457a3ca
20261203140000_review_collaboration 1f377f5e6329aa540beb968c555d2ac52e1b5fd80c239f9b232f9a84ec135fef
20261203150000_decision_model_ux_contracts de426e809871964e0c10d88daa4fc87174ca2cb9cf6912e9e9db2853e2b96402
20261203150000_hosted_build_sharing 748eab3962939e251c20130a996a9f53c142e73ee9e60fa1c7d4db5ee455cb1c
20261204120000_repository_access_levels 1885679d319212be3c13ebde4b91552e66f921f28e0bb65b93f68a46e18df0ea
20261204120500_canvas_connections cbe11e92fff9dca821c3fc90ba2808c0e4bfc3b131a963ffe8182b6f217f3245
20261204130000_decision_runtime_deletions e48974a89cc0c77d6b75f27ba7af2c2ca5657ef363c85b544e1bc9a1a937938b
20261210120000_github_workflow_builds 93250df5784cde8c28b995bc13cc3570f60414fabeb8c58bfbde4e5953d83932
20261215120000_github_webhook_recovery 642c1135c8408e2812826f7d7edc5523bc339817d95c0cc67d7eb16861751560
20261216120000_github_branch_identity 901becef6aaceeebd2055948d62b7735f2360e5b63405d64c8c7596aaed15a46
20261217120000_github_recovery_ordering 905e175d8aae216996c9300f44a61eae4da73a82a7720bba31103ea3a81ab72b
20261218120000_github_build_run_completions 3fda20ec0af45899fa3730f3df22d06d5d39548234b3d0ea5116a97519ee80c2
20261219120000_decision_agent_evaluations 16fc247a6ed2837a3803c5cad5f2d445e8aca852df2cfa530638da3d988c37c6
20261220120000_learning_decision_actions fb01916914d339a3cc4087aaa17babdcaa9d34277535f35ba77038e9ca7119af
20261220120000_private_preview_access 199a484b924de748311359738c2aac43e43b8b9241937299b02004a58c220cbc
20261220130000_private_preview_access_identity 03a0f923894a42ecf86326811e9b88aa96935eb47262fb533171327259df5bb5
20261220140000_private_preview_publication fb310d59fbdced75361b8eee117cedb63ff359e8bc3449d2c8f8096aa6b7d0ed
20261220150000_inbox_unread_lookup 667a7c4064f2c59a1cc14749585ebb9055707c9fd7cd31ac83fff8320c856a14
20261220160000_add_decision_review_snapshot 655c46f37ed61cf42a20248d06919c8c27b157d78a169c29796e6d1c335803b9
20261220170000_pin_learning_decision_store e333744bb0af50d93d6c2d792855f43f2960bfc532f09cc41744ed4d6cb03951
20261221120000_public_share_exports 4b63ae6a57e3d3c15e948900e70aa689c6d0c2a7a36e7155a7da1763593d4ddc
20261223170000_agent_connections 97140d0e5940967e7d90ea4f0b27bd5f2970ac392a69eea099d114acfe4a5449
20261223171000_pick_and_polish_note_receipts bd0ada7a81537e2224d54c7e5bfdf4de8ec6953b746b17dc513c6c7a44ff0e96
20261223172000_learning_run_sources cee7753cb006c012165f14781f000881aa18ac5581eed80f7aff5a3749ef0864
20261224120000_repository_learning_settings 121c425b00afd97de3374a505303de51d5bd7da10b08aedfc81dc9bbc7b3a4f9
20261224130000_learning_activity_days 7f4f5e27a3c6c8f667b9a7b2d57613d215b65f8b1f5f7500fdae2e2bc0e144a4
20261224140000_learning_shares 4f7b7322502b41b2fbbed7333432a1b10ec3a03c21dc52ff456e363c4100decf
20261224170000_evaluation_settings fc7341410b011020ad76a314f6d7036341a6375cb65feacea58b71d78cc1917a
20261225090000_learning_evaluation_runs 672e0ff39844818669cb242823383eaeb8a96eb488082fc6d9d6fb0b29abf933
20261226090000_reviewer_verified_scores a4662900d42733d46d7cb9a6dcab29cc777d99b6dbd8c71e7e783c78d0ceefd1
20261227090000_learning_update_runs 48dd5873e923dc34325a4cce08f0c8cab02808a23d9fc75a764e3333ed1e6959
20261228090000_learning_update_decisions 3b060e58f35dcca6b817e829a916b0dee9d6f8b0d5f0aa70553af835467809d7
20261229090000_learning_review_feedback c55308bbed93004f68f453342af05efe957c878d35dcc2632e55345daf055c2d
`
  .trim()
  .split("\n")
  .map((line) => line.split(" ") as [string, string])

function suffix(migration: string) {
  return migration.replace(/^\d{14}_/, "")
}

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

async function runPrisma(databaseUrl: string, args: string[], migrationsPath = migrationsRoot) {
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
      [join(hubRoot, "node_modules/prisma/build/index.js"), ...args, "--config", config],
      { cwd: hubRoot, timeout: 60_000 },
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function listMigrations() {
  return (await readdir(migrationsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort()
}

async function deployPreReorderHistory(databaseUrl: string, lineEnding: string) {
  const directory = await mkdtemp(join(tmpdir(), "replica-pre-reorder-migrations-"))
  try {
    const migrations = await listMigrations()
    await copyFile(
      join(migrationsRoot, "migration_lock.toml"),
      join(directory, "migration_lock.toml"),
    )
    for (const [name, checksum] of preReorderHistory) {
      const migration = migrations.find((current) => suffix(current) === suffix(name))!
      const sql = await readFile(join(migrationsRoot, migration, "migration.sql"), "utf8")
      expect(createHash("sha256").update(sql).digest("hex")).toBe(checksum)
      await mkdir(join(directory, name))
      await writeFile(join(directory, name, "migration.sql"), sql.replaceAll("\n", lineEnding))
    }
    await runPrisma(databaseUrl, ["migrate", "deploy"], directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function readLedger(client: pg.Client) {
  const { rows } = await client.query<{ migration_name: string }>(
    "SELECT migration_name FROM _prisma_migrations ORDER BY migration_name",
  )
  return rows.map(({ migration_name }) => migration_name)
}

function rename(client: pg.Client) {
  return renameReorderedMigrations({ client, signal: new AbortController().signal })
}

async function createLedger(client: pg.Client) {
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
}

async function recordMigration(client: pg.Client, name: string, checksum: string, status: string) {
  await client.query(
    `INSERT INTO _prisma_migrations (id, checksum, finished_at, rolled_back_at, migration_name)
     VALUES (gen_random_uuid(), $1, CASE WHEN $2 <> 'failed' THEN now() END,
             CASE WHEN $2 = 'rolled back' THEN now() END, $3)`,
    [checksum, status, name],
  )
}

describe("renameReorderedMigrations()", () => {
  it.each([
    { checkout: "LF", lineEnding: "\n" },
    { checkout: "CRLF", lineEnding: "\r\n" },
  ])(
    "renames history from a pre-#466 $checkout checkout so deploy applies only later migrations",
    async ({ lineEnding }) => {
      await withDatabase(async (databaseUrl, client) => {
        await deployPreReorderHistory(databaseUrl, lineEnding)

        await expect(rename(client)).resolves.toEqual({ renamed: 43, current: 0 })
        const renamed = await readLedger(client)
        await runPrisma(databaseUrl, ["migrate", "deploy"])

        const migrations = await listMigrations()
        const preReorder = new Set(preReorderHistory.map(([name]) => suffix(name)))
        expect(renamed).toEqual(migrations.filter((name) => preReorder.has(suffix(name))))
        const ledger = await readLedger(client)
        expect(ledger).toEqual(migrations)
        expect(ledger.filter((name) => !renamed.includes(name))).toEqual(
          migrations.filter((name) => !preReorder.has(suffix(name))),
        )
        await expect(rename(client)).resolves.toEqual({ renamed: 0, current: 43 })
      })
    },
    180_000,
  )

  it("recovers after a failed deploy once the failed migration is marked rolled back", async () => {
    await withDatabase(async (databaseUrl, client) => {
      await deployPreReorderHistory(databaseUrl, "\n")
      await expect(runPrisma(databaseUrl, ["migrate", "deploy"])).rejects.toThrow("P3018")
      const failed = await readLedger(client)

      await expect(rename(client)).rejects.toThrow("nothing was renamed")
      expect(await readLedger(client)).toEqual(failed)
      await runPrisma(databaseUrl, [
        "migrate",
        "resolve",
        "--rolled-back",
        "20261201160000_github_scoping_activation",
      ])

      await expect(rename(client)).resolves.toEqual({ renamed: 42, current: 1 })
      await runPrisma(databaseUrl, ["migrate", "deploy"])
      await expect(runPrisma(databaseUrl, ["migrate", "status"])).resolves.toBeUndefined()
    })
  }, 180_000)

  it("leaves databases without migration history unchanged", async () => {
    await withDatabase(async (_databaseUrl, client) => {
      await expect(rename(client)).resolves.toEqual({ renamed: 0, current: 0 })
      const { rows } = await client.query<{ exists: boolean }>(
        "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists",
      )
      expect(rows[0]!.exists).toBe(false)
    })
  })

  it("accepts databases installed with the current migration names", async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
    await client.connect()
    try {
      await expect(rename(client)).resolves.toEqual({ renamed: 0, current: 43 })
    } finally {
      await client.end()
    }
  })

  const [valid, ambiguous] = reorderedMigrations
  it.each([
    { history: "a changed checksum", checksum: "0".repeat(64), status: "finished" },
    { history: "a failed record", checksum: ambiguous.checksum, status: "failed" },
    { history: "a rolled-back record", checksum: ambiguous.checksum, status: "rolled back" },
    {
      history: "a changed record under the new name",
      checksum: ambiguous.checksum,
      status: "finished",
      renamedChecksum: "0".repeat(64),
    },
  ])("stops without renaming anything when history has $history", async (record) => {
    await withDatabase(async (_databaseUrl, client) => {
      await createLedger(client)
      await recordMigration(client, valid.from, valid.checksum, "finished")
      await recordMigration(client, ambiguous.from, record.checksum, record.status)
      if (record.renamedChecksum) {
        await recordMigration(client, ambiguous.to, record.renamedChecksum, "finished")
      }
      const before = await readLedger(client)

      await expect(rename(client)).rejects.toThrow(
        "nothing was renamed and no migrations were applied",
      )

      expect(await readLedger(client)).toEqual(before)
      expect(logger.error).toHaveBeenCalledWith(
        { migrations: [ambiguous.from] },
        expect.stringContaining("hub/docs/database.md"),
      )
    })
  })

  it("does not commit renames when setup stops while the ledger is locked", async () => {
    await withDatabase(async (databaseUrl, client) => {
      await createLedger(client)
      await recordMigration(client, valid.from, valid.checksum, "finished")
      const blocker = new pg.Client({ connectionString: databaseUrl })
      const renamer = new pg.Client({ connectionString: databaseUrl })
      await blocker.connect()
      await renamer.connect()
      try {
        await blocker.query("BEGIN")
        await blocker.query("SELECT * FROM _prisma_migrations FOR UPDATE")
        const { rows } = await blocker.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")
        const controller = new AbortController()
        const renaming = renameReorderedMigrations({
          client: renamer,
          signal: controller.signal,
        }).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        )
        await waitForBlockedQuery(client, rows[0]!.pid, "FOR UPDATE")

        controller.abort()
        await blocker.query("COMMIT")

        await expect(renaming).resolves.toMatchObject({ error: { name: "AbortError" } })
        expect(await readLedger(client)).toEqual([valid.from])
      } finally {
        await blocker.end()
        await renamer.end()
      }
    })
  })
})
