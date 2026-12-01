import { randomUUID } from "node:crypto"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"

import { runLearningCommand } from "../../../integrations/learning/run-learning-command"
import { validatePrivateStorageRoot } from "../../../utils/validate-private-storage-root"
import { executeLearningDecision } from "."

vi.mock("../../../integrations/learning/run-learning-command", () => ({
  runLearningCommand: vi.fn(),
}))
vi.mock("../../../utils/validate-private-storage-root", () => ({
  validatePrivateStorageRoot: vi.fn(),
}))

describe("executeLearningDecision()", () => {
  it("accepts a database learning without creating a local store", async () => {
    const directory = resolve(`server/domains/learning/.decision-test-${randomUUID()}`)
    const learningDatabaseUrl = "postgresql://learning.example/replica"
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue(directory)
    vi.mocked(runLearningCommand).mockResolvedValue({})

    const result = await executeLearningDecision({
      actor: "human:mona",
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      decision: { decision: "accept", digest: `sha256:${"a".repeat(64)}` },
      learningDatabaseUrl,
      learningId: "mem_1",
      nodePath: "/node",
      operationId: "22222222-2222-4222-8222-222222222222",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(result.notice).toBe("Learning accepted.")
    const [arguments_, options] = vi.mocked(runLearningCommand).mock.calls[0]!
    expect(arguments_).toEqual(expect.arrayContaining(["accept", "mem_1"]))
    expect(arguments_).not.toContain(learningDatabaseUrl)
    expect(options).toMatchObject({ learningDatabaseUrl })
    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("applies a local Hub decision to the Solo store", async () => {
    const soloDirectory = await mkdtemp(join(tmpdir(), "replica-solo-decision-test-"))
    const soloStoreKey = `sha256:${"a".repeat(64)}`
    const repositoryScope = "local/repositories/11111111-2222-4333-8444-555555555555"
    try {
      await writeFile(
        join(soloDirectory, "config.json"),
        JSON.stringify({
          localRepository: { id: "11111111-2222-4333-8444-555555555555" },
        }),
      )
      vi.mocked(runLearningCommand).mockResolvedValue({})

      await executeLearningDecision({
        actor: "human:mona",
        applicationRoot: "/app",
        cliPath: "/app/replica-learning.mjs",
        decision: { decision: "accept", digest: `sha256:${"a".repeat(64)}` },
        learningId: "mem_1",
        nodePath: "/node",
        operationId: "22222222-2222-4222-8222-222222222222",
        repositoryId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        repositoryScope,
        root: "/private/learning",
        soloDirectory,
        soloStoreKey,
        staticDirectories: [],
      })

      const [arguments_] = vi.mocked(runLearningCommand).mock.calls[0]!
      expect(arguments_).toEqual(
        expect.arrayContaining([
          "--dir",
          soloDirectory,
          "--repository",
          repositoryScope,
          "--solo-store",
          soloStoreKey,
        ]),
      )
      expect(arguments_).not.toContain("--legacy-repository")
    } finally {
      await rm(soloDirectory, { force: true, recursive: true })
    }
  })

  it("passes edit fields through private files and removes them after completion", async () => {
    const directory = await mkdtemp(join(tmpdir(), "replica-learning-decision-test-"))
    const title = "-private title"
    const content = "-private content"
    const reason = "-private repository context"
    let temporaryDirectory: string | undefined
    try {
      await writeFile(join(directory, "config.json"), "{}")
      vi.mocked(validatePrivateStorageRoot).mockResolvedValue(directory)
      vi.mocked(runLearningCommand).mockImplementation(async (arguments_) => {
        for (const value of [title, content, reason]) {
          expect(arguments_).not.toContain(value)
        }
        expect(arguments_).toEqual(
          expect.arrayContaining([
            "--repository",
            "github.com/repositories/123",
            "--legacy-repository",
            "github.com/repositories/11111111-2222-4333-8444-555555555555",
          ]),
        )
        for (const [flag, expected] of [
          ["--title-file", title],
          ["--content-file", content],
          ["--reason-file", reason],
        ] as const) {
          const index = arguments_.indexOf(flag)
          expect(index).toBeGreaterThan(-1)
          const path = arguments_[index + 1]
          if (!path) throw new Error(`Expected ${flag} path.`)
          temporaryDirectory = dirname(path)
          expect(await readFile(path, "utf8")).toBe(expected)
          expect((await stat(path)).mode & 0o777).toBe(0o600)
        }
        return {}
      })

      await expect(
        executeLearningDecision({
          actor: "human:mona",
          applicationRoot: "/app",
          cliPath: "/app/replica-learning.mjs",
          decision: {
            decision: "edit",
            digest: `sha256:${"a".repeat(64)}`,
            title,
            content,
            reason,
          },
          learningId: "mem_1",
          nodePath: "/node",
          operationId: "22222222-2222-4222-8222-222222222222",
          repositoryId: "11111111-2222-4333-8444-555555555555",
          repositoryScope: "github.com/repositories/123",
          root: "/private/learning",
          staticDirectories: [],
        }),
      ).resolves.toEqual({ notice: "Learning updated." })
      if (!temporaryDirectory) throw new Error("Expected a private decision directory.")
      await expect(stat(temporaryDirectory)).rejects.toMatchObject({ code: "ENOENT" })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it("removes edit files when the learning command fails", async () => {
    let temporaryDirectory: string | undefined
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue("/private/learning")
    vi.mocked(runLearningCommand).mockImplementation((arguments_) => {
      const index = arguments_.indexOf("--reason-file")
      expect(index).toBeGreaterThan(-1)
      const path = arguments_[index + 1]
      if (!path) throw new Error("Expected reason file path.")
      temporaryDirectory = dirname(path)
      return Promise.reject(new Error("command failed"))
    })

    await expect(
      executeLearningDecision({
        actor: "human:mona",
        applicationRoot: "/app",
        cliPath: "/app/replica-learning.mjs",
        decision: {
          decision: "edit",
          digest: `sha256:${"a".repeat(64)}`,
          reason: "outdated",
        },
        learningId: "mem_1",
        nodePath: "/node",
        operationId: "22222222-2222-4222-8222-222222222222",
        repositoryId: "11111111-2222-4333-8444-555555555555",
        repositoryScope: "github.com/repositories/123",
        root: "/private/learning",
        learningDatabaseUrl: "postgresql://learning.example/replica",
        staticDirectories: [],
      }),
    ).rejects.toThrow("command failed")

    if (!temporaryDirectory) throw new Error("Expected a private decision directory.")
    await expect(stat(temporaryDirectory)).rejects.toMatchObject({ code: "ENOENT" })
  })

  it("propagates an inaccessible store so durable reconciliation stays pending", async () => {
    vi.mocked(validatePrivateStorageRoot).mockRejectedValue(
      Object.assign(new Error("denied"), { code: "EACCES" }),
    )

    await expect(
      executeLearningDecision({
        actor: "human:mona",
        applicationRoot: "/app",
        cliPath: "/app/replica-learning.mjs",
        decision: { decision: "retire", reason: "obsolete" },
        learningId: "mem_1",
        nodePath: "/node",
        operationId: "22222222-2222-4222-8222-222222222222",
        repositoryId: "11111111-2222-4333-8444-555555555555",
        repositoryScope: "github.com/repositories/123",
        root: "/private/learning",
        staticDirectories: [],
      }),
    ).rejects.toMatchObject({ code: "EACCES" })
  })
  it("applies a suggested update with its operation ID and private wording", async () => {
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue("/private/learning/repository")
    vi.mocked(runLearningCommand)
      .mockResolvedValueOnce({ updates: [{ id: "upd_1", state: "open" }] })
      .mockImplementationOnce(async (arguments_) => {
        expect(arguments_).toEqual(
          expect.arrayContaining([
            "apply-update",
            "upd_1",
            "--operation-id",
            "33333333-3333-4333-8333-333333333333",
          ]),
        )
        const index = arguments_.indexOf("--content-file")
        expect(await readFile(arguments_[index + 1]!, "utf8")).toBe("Put labels above inputs.")
        return { stored: true }
      })

    const result = await executeLearningDecision({
      actor: "human:mona",
      applicationRoot: "/app",
      cliPath: "/app/replica-learning.mjs",
      decision: {
        decision: "apply_update",
        proposalId: "upd_1",
        content: "Put labels above inputs.",
        reason: "The suggestion matches what reviewers asked for.",
      },
      learningDatabaseUrl: "postgresql://learning.example/replica",
      learningId: "mem_1",
      nodePath: "/node",
      operationId: "33333333-3333-4333-8333-333333333333",
      repositoryId: "11111111-2222-4333-8444-555555555555",
      repositoryScope: "github.com/repositories/123",
      root: "/private/learning",
      staticDirectories: [],
    })

    expect(result.notice).toBe("Suggested update applied.")
    expect(vi.mocked(runLearningCommand).mock.calls[0]![0]).toEqual(
      expect.arrayContaining(["updates", "mem_1"]),
    )
  })

  it("refuses a suggested update that belongs to another learning", async () => {
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue("/private/learning/repository")
    vi.mocked(runLearningCommand)
      .mockReset()
      .mockResolvedValueOnce({ updates: [{ id: "upd_1", state: "open" }] })

    await expect(
      executeLearningDecision({
        actor: "human:mona",
        applicationRoot: "/app",
        cliPath: "/app/replica-learning.mjs",
        decision: { decision: "dismiss_update", proposalId: "upd_other", reason: "Not needed." },
        learningDatabaseUrl: "postgresql://learning.example/replica",
        learningId: "mem_1",
        nodePath: "/node",
        operationId: "33333333-3333-4333-8333-333333333333",
        repositoryId: "11111111-2222-4333-8444-555555555555",
        repositoryScope: "github.com/repositories/123",
        root: "/private/learning",
        staticDirectories: [],
      }),
    ).rejects.toMatchObject({ code: "not_found" })
    expect(runLearningCommand).toHaveBeenCalledTimes(1)
  })

  it("refuses a suggested update another administrator already decided", async () => {
    vi.mocked(validatePrivateStorageRoot).mockResolvedValue("/private/learning/repository")
    vi.mocked(runLearningCommand)
      .mockReset()
      .mockResolvedValueOnce({ updates: [{ id: "upd_1", state: "applied" }] })

    await expect(
      executeLearningDecision({
        actor: "human:mona",
        applicationRoot: "/app",
        cliPath: "/app/replica-learning.mjs",
        decision: {
          decision: "apply_update",
          proposalId: "upd_1",
          content: "Put labels above inputs.",
          reason: "The suggestion matches what reviewers asked for.",
        },
        learningDatabaseUrl: "postgresql://learning.example/replica",
        learningId: "mem_1",
        nodePath: "/node",
        operationId: "33333333-3333-4333-8333-333333333333",
        repositoryId: "11111111-2222-4333-8444-555555555555",
        repositoryScope: "github.com/repositories/123",
        root: "/private/learning",
        staticDirectories: [],
      }),
    ).rejects.toMatchObject({ code: "stale_review" })
    expect(runLearningCommand).toHaveBeenCalledTimes(1)
  })
})
