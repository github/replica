import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

import { findSoloLearningStore } from "."

describe("findSoloLearningStore()", () => {
  it("finds a local checkout store with its GitHub repository scope", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-solo-store-test-"))
    try {
      const localPath = join(await realpath(root), "checkout")
      const directory = join(localPath, ".replica", "learning")
      await mkdir(directory, { recursive: true })
      await writeFile(
        join(directory, "config.json"),
        JSON.stringify({ githubRepository: { id: "123" } }),
      )
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath }),
      }

      await expect(findSoloLearningStore({ repository }, "repository-id")).resolves.toEqual({
        directory,
        repositoryScope: "github.com/repositories/123",
      })
      expect(repository.findUnique).toHaveBeenCalledWith({
        where: { id: "repository-id" },
        select: { githubRepositoryId: true, localPath: true },
      })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("finds a local checkout store with its local repository scope", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-solo-store-test-"))
    try {
      const localPath = join(await realpath(root), "checkout")
      const directory = join(localPath, ".replica", "learning")
      await mkdir(directory, { recursive: true })
      await writeFile(
        join(directory, "config.json"),
        JSON.stringify({ localRepository: { id: "11111111-2222-4333-8444-555555555555" } }),
      )
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath }),
      }

      await expect(findSoloLearningStore({ repository }, "repository-id")).resolves.toEqual({
        directory,
        repositoryScope: "local/repositories/11111111-2222-4333-8444-555555555555",
      })
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("ignores a store reached through a symbolic link outside the checkout", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-solo-store-test-"))
    try {
      const localPath = join(await realpath(root), "checkout")
      const storeLink = join(localPath, ".replica", "learning")
      const outsideStore = join(root, "outside-learning")
      await mkdir(join(localPath, ".replica"), { recursive: true })
      await mkdir(outsideStore, { recursive: true })
      await writeFile(
        join(outsideStore, "config.json"),
        JSON.stringify({ githubRepository: { id: "123" } }),
      )
      await symlink(outsideStore, storeLink)
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath }),
      }

      await expect(findSoloLearningStore({ repository }, "repository-id")).resolves.toBeNull()
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("ignores a config file reached through a symbolic link", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-solo-store-test-"))
    try {
      const localPath = join(await realpath(root), "checkout")
      const directory = join(localPath, ".replica", "learning")
      const outsideConfig = join(root, "outside-config.json")
      await mkdir(directory, { recursive: true })
      await writeFile(outsideConfig, JSON.stringify({ githubRepository: { id: "123" } }))
      await symlink(outsideConfig, join(directory, "config.json"))
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: null, localPath }),
      }

      await expect(findSoloLearningStore({ repository }, "repository-id")).resolves.toBeNull()
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })

  it("ignores a Solo store for a GitHub-backed repository", async () => {
    const root = await mkdtemp(join(tmpdir(), "replica-solo-store-test-"))
    try {
      const localPath = join(await realpath(root), "checkout")
      const directory = join(localPath, ".replica", "learning")
      await mkdir(directory, { recursive: true })
      await writeFile(
        join(directory, "config.json"),
        JSON.stringify({ githubRepository: { id: "123" } }),
      )
      const repository = {
        findUnique: vi.fn().mockResolvedValue({ githubRepositoryId: 456n, localPath }),
      }

      await expect(findSoloLearningStore({ repository }, "repository-id")).resolves.toBeNull()
    } finally {
      await rm(root, { force: true, recursive: true })
    }
  })
})
