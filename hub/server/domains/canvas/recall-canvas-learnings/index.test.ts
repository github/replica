import { mkdtemp, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import { LearningCommandError } from "../../../integrations/learning/run-learning-command/errors.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { recallCanvasLearnings } from "."

const runLearningCommand = vi.hoisted(() => vi.fn())
const withLearningExecutionLock = vi.hoisted(() => vi.fn())
vi.mock("../../../integrations/learning/run-learning-command/index.ts", () => ({
  runLearningCommand,
}))
vi.mock("../../../integrations/postgres/with-learning-execution-lock/index.ts", () => ({
  withLearningExecutionLock,
}))

async function recall(learningDatabaseUrl: string | null = "postgresql://learning") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "replica-canvas-recall-")))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return recallCanvasLearnings({
    databaseUrl: "postgresql://hub",
    learning: {
      cliPath: "replica-learning",
      ...(learningDatabaseUrl ? { learningDatabaseUrl } : {}),
      nodePath: process.execPath,
      root: join(root, "learning"),
      staticDirectories: [],
    },
    repository: { id: "9f8f1d8e-4c1a-4a4b-8d43-6a9f6a6e7f10", githubRepositoryId: 42n },
    connectionId: 7,
  })
}

describe("recallCanvasLearnings()", () => {
  it("records the recall for the connection and returns each learning's ID and digest", async () => {
    withLearningExecutionLock.mockImplementation(
      ({ run }: { run: (signal: AbortSignal) => unknown }) => run(new AbortController().signal),
    )
    runLearningCommand.mockResolvedValueOnce({
      guidanceId: "guidance",
      text: "Use tokens.",
      memories: [{ id: "mem_1", contentDigest: "sha256:abc", content: "Use tokens." }],
    })
    await expect(recall()).resolves.toEqual({
      status: "ok",
      text: "Use tokens.",
      memories: [{ id: "mem_1", digest: "sha256:abc" }],
    })
    const arguments_ = runLearningCommand.mock.calls[0]![0] as string[]
    expect(arguments_[0]).toBe("recall")
    expect(arguments_).toEqual(
      expect.arrayContaining([
        "--actor",
        "agent:hub-canvas-connection-7",
        "--repository",
        "github.com/repositories/42",
      ]),
    )
    expect(arguments_).not.toContain("--preview")
  })

  it("reports learnings off when the repository has no store", async () => {
    await expect(recall(null)).resolves.toEqual({ status: "off" })
    expect(withLearningExecutionLock).not.toHaveBeenCalled()
  })

  it("gives no text when no learning applies", async () => {
    withLearningExecutionLock.mockImplementation(
      ({ run }: { run: (signal: AbortSignal) => unknown }) => run(new AbortController().signal),
    )
    runLearningCommand.mockResolvedValueOnce({ text: "No learnings.", memories: [] })
    await expect(recall()).resolves.toEqual({ status: "ok", text: "", memories: [] })
  })

  it("reports a busy or failing store as unavailable, but not an unexpected error", async () => {
    withLearningExecutionLock.mockRejectedValueOnce(new LearningExecutionBusyError())
    await expect(recall()).resolves.toEqual({ status: "unavailable", reason: "busy" })
    withLearningExecutionLock.mockRejectedValueOnce(
      new LearningCommandError("storage_corrupt", "Damaged."),
    )
    await expect(recall()).resolves.toEqual({ status: "unavailable", reason: "storage_corrupt" })
    withLearningExecutionLock.mockRejectedValueOnce(new TypeError("bug"))
    await expect(recall()).rejects.toThrow("bug")
  })

  it("answers within its deadline when the store doesn't", async () => {
    withLearningExecutionLock.mockReturnValueOnce(new Promise(() => {}))
    const started = Date.now()
    await expect(recall()).resolves.toEqual({ status: "unavailable", reason: "timeout" })
    expect(Date.now() - started).toBeLessThan(3_000)
  })
})
