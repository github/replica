import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"

import { findSoloLearningStore } from "."

describe("findSoloLearningStore()", () => {
  const command = {
    cliPath: resolve("../packages/learning/bin/replica-learning.mjs"),
    nodePath: process.execPath,
  }
  it("uses Solo's cached GitHub identity only while it names the current origin", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "replica-solo-store-"))
    try {
      const directory = join(root, ".replica", "learning")
      await mkdir(directory, { recursive: true, mode: 0o700 })
      execFileSync("git", ["init", "-q", root])
      execFileSync("git", [
        "-C",
        root,
        "remote",
        "add",
        "origin",
        "git@github.com:Team/Example.git",
      ])
      await writeFile(join(root, ".gitignore"), ".replica/\n")
      const config = {
        schemaVersion: "replica.learning-config/v1",
        githubRepository: {
          id: "123",
          remote: "github.com/team/example",
          legacyRepository: "team/example",
        },
      }
      const configPath = join(directory, "config.json")
      await writeFile(configPath, JSON.stringify(config))
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath: root }),
      }
      function find() {
        return findSoloLearningStore({ repository }, "repo", command)
      }

      await expect(find()).resolves.toMatchObject({
        repositoryScope: "github.com/repositories/123",
      })
      execFileSync("git", [
        "-C",
        root,
        "remote",
        "set-url",
        "origin",
        "https://github.com/team/other",
      ])
      await expect(find()).rejects.toMatchObject({ code: "solo_identity_unresolved" })
      const id = "11111111-2222-4333-8444-555555555555"
      await writeFile(configPath, JSON.stringify({ ...config, localRepository: { id } }))
      await expect(find()).resolves.toMatchObject({ repositoryScope: `local/repositories/${id}` })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("refuses a config or store redirected through a symbolic link", async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "replica-solo-store-"))
    try {
      const localPath = join(root, "checkout")
      const directory = join(localPath, ".replica", "learning")
      const outside = join(root, "outside")
      await mkdir(directory, { recursive: true, mode: 0o700 })
      execFileSync("git", ["init", "-q", localPath])
      await writeFile(join(localPath, ".gitignore"), ".replica/\n")
      await mkdir(outside, { mode: 0o700 })
      await writeFile(
        join(outside, "config.json"),
        JSON.stringify({
          schemaVersion: "replica.learning-config/v1",
          localRepository: { id: "11111111-2222-4333-8444-555555555555" },
        }),
      )
      await symlink(join(outside, "config.json"), join(directory, "config.json"))
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath }),
      }
      function find() {
        return findSoloLearningStore({ repository }, "repo", command)
      }
      await expect(find()).rejects.toMatchObject({ code: "solo_store_unusable" })
      await rm(directory, { recursive: true })
      await symlink(outside, directory)
      await expect(find()).rejects.toMatchObject({ code: "solo_store_unusable" })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("does not inspect a checkout for a GitHub-backed repository", async () => {
    const repository = {
      findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: 456n, localPath: "/checkout" }),
    }
    await expect(findSoloLearningStore({ repository }, "repo", command)).resolves.toBeNull()
  })
})
