import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import pino from "pino"
import { describe, expect, it, vi } from "vitest"

import { prisma } from "../../../../integrations/prisma"
import { getDatabaseUrl } from "../../../../../test/database/get-database-url"
import { createLearningsRouteDependencies } from "."

describe("local learning setup", () => {
  it("distinguishes a missing store, an unresolved GitHub ID and an invalid configuration", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "replica-solo-setup-"))
    try {
      execFileSync("git", ["init", "-q", root])
      execFileSync("git", [
        "-C",
        root,
        "remote",
        "add",
        "origin",
        "https://github.com/team/example",
      ])
      await writeFile(join(root, ".gitignore"), ".replica/\n")
      const repository = await prisma.repository.create({
        data: { defaultBranch: "main", localPath: root, nameWithOwner: "local/example" },
      })
      const dependencies = await createLearningsRouteDependencies(
        { HUB_APPLICATION_ORIGIN: "https://hub.example.test", DATABASE_URL: getDatabaseUrl() },
        { restore: vi.fn() },
        pino({ level: "silent" }),
      )
      function overview() {
        return dependencies.getOverview({ repositoryId: repository.id, viewer: "human:mona" })
      }
      await expect(overview()).resolves.toMatchObject({
        solo: true,
        localLearningSetupNeeded: true,
        loadError: null,
      })
      const directory = join(root, ".replica", "learning")
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const config = join(directory, "config.json")
      await writeFile(
        config,
        JSON.stringify({
          schemaVersion: "replica.learning-config/v1",
          memory: { provider: "jsonl" },
        }),
      )
      const unresolved = await overview()
      expect(unresolved.localLearningSetupNeeded).toBe(false)
      expect(unresolved.loadError).toMatch(/start local learning mode/i)
      await writeFile(config, "{")
      const unusable = await overview()
      expect(unusable.localLearningSetupNeeded).toBe(false)
      expect(unusable.loadError).toContain(".replica/learning/config.json")
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })
})
