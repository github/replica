import { execFile } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import pg from "pg"
import { describe, expect, it } from "vitest"

import { runLearningCommand } from "../../integrations/learning/run-learning-command/index.ts"
import { learningStoreArguments } from "../../domains/learning/learning-store-arguments/index.ts"
import { grantLearningDatabaseAccess } from "./index.ts"

const cliPath = fileURLToPath(
  new URL("../../../../packages/learning/bin/replica-learning.mjs", import.meta.url),
)

describe("grantLearningDatabaseAccess()", () => {
  it("lets the learning login open a new repository and delete its learnings", async () => {
    const adminUrl = process.env.TEST_DATABASE_URL
    if (!adminUrl) throw new Error("TEST_DATABASE_URL is required.")
    const name = `replica_learning_grants_${randomBytes(8).toString("hex")}`
    const password = randomBytes(16).toString("hex")
    const admin = new pg.Client({ connectionString: adminUrl })
    await admin.connect()
    const directory = await mkdtemp(join(tmpdir(), "replica-learning-grants-"))
    try {
      await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(name)}`)
      await admin.query(
        `DO $$ BEGIN
          CREATE ROLE replica_learning_runtime LOGIN;
        EXCEPTION WHEN duplicate_object THEN NULL;
        END $$`,
      )
      await admin.query(
        `ALTER ROLE replica_learning_runtime LOGIN PASSWORD ${pg.escapeLiteral(password)}`,
      )
      await admin.query(
        `GRANT CONNECT ON DATABASE ${pg.escapeIdentifier(name)} TO replica_learning_runtime`,
      )
      const migrationUrl = new URL(adminUrl)
      migrationUrl.pathname = name
      await promisify(execFile)(process.execPath, [cliPath, "migrate"], {
        env: { ...process.env, REPLICA_LEARNING_MIGRATION_DATABASE_URL: migrationUrl.toString() },
        timeout: 60_000,
      })
      await grantLearningDatabaseAccess(migrationUrl.toString())
      const runtimeUrl = new URL(migrationUrl)
      runtimeUrl.username = "replica_learning_runtime"
      runtimeUrl.password = password
      const store = learningStoreArguments({
        directory,
        repositoryId: randomUUID(),
        repositoryScope: "github.com/repositories/1",
      })
      const options = { cliPath, learningDatabaseUrl: runtimeUrl.toString() }

      await expect(runLearningCommand(["memories", ...store], options)).resolves.toEqual([])
      await expect(
        runLearningCommand(
          [
            "delete-repository",
            "--by",
            "github:admin",
            "--confirm",
            "repositories/1",
            ...store,
          ],
          options,
        ),
      ).resolves.toBeDefined()
    } finally {
      await rm(directory, { force: true, recursive: true })
      await admin.query(`DROP DATABASE IF EXISTS ${pg.escapeIdentifier(name)} WITH (FORCE)`)
      await admin.query("DROP ROLE IF EXISTS replica_learning_runtime")
      await admin.end()
    }
  }, 120_000)
})
