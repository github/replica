import { describe, expect, it, vi } from "vitest"

import { reconcileLearningDecisionOperation } from "."

const operation = {
  id: "11111111-2222-4333-8444-555555555555",
  actorMembershipId: "22222222-2222-4222-8222-222222222222",
  decision: "accept",
  learningId: "mem_1",
  repositoryId: "33333333-3333-4333-8333-333333333333",
  repositoryScope: "github.com/repositories/123",
  soloStoreKey: null,
}

describe("reconcileLearningDecisionOperation()", () => {
  it("records success when the package store contains the intended decision", async () => {
    const finish = vi.fn().mockResolvedValue(undefined)
    const runCommand = vi.fn().mockResolvedValue({ state: "accepted" })

    await reconcileLearningDecisionOperation(operation, {
      finish,
      prepare: vi.fn().mockResolvedValue({
        directory: "/private/store",
        repositoryScope: "github.com/repositories/123",
        repositoryId: operation.repositoryId,
      }),
      runCommand,
      withLock: async (run) => await run(new AbortController().signal),
    })

    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: operation.id,
        outcome: "succeeded",
      }),
    )
    expect(runCommand).toHaveBeenCalledWith(
      expect.arrayContaining([
        "--repository",
        "github.com/repositories/123",
        "--legacy-repository",
        `github.com/repositories/${operation.repositoryId}`,
      ]),
      expect.anything(),
    )
  })

  it("keeps the durable intent pending when the package store cannot be read", async () => {
    const finish = vi.fn()

    await expect(
      reconcileLearningDecisionOperation(operation, {
        finish,
        prepare: vi.fn().mockRejectedValue(Object.assign(new Error("denied"), { code: "EACCES" })),
        runCommand: vi.fn(),
        withLock: async (run) => await run(new AbortController().signal),
      }),
    ).rejects.toMatchObject({ code: "EACCES" })
    expect(finish).not.toHaveBeenCalled()
  })

  it("checks a Solo receipt in the scope and provider recorded before interruption", async () => {
    const soloStoreKey = `sha256:${"c".repeat(64)}`
    const runCommand = vi.fn().mockResolvedValue({ state: "accepted" })
    const finish = vi.fn()
    await reconcileLearningDecisionOperation(
      { ...operation, soloStoreKey },
      {
        prepare: vi.fn().mockResolvedValue({ directory: "/checkout/.replica/learning" }),
        finish,
        runCommand,
        withLock: (run) => run(new AbortController().signal),
      },
    )
    expect(runCommand.mock.calls[0]?.[0]).toEqual([
      "operation-status",
      operation.learningId,
      "--operation-id",
      operation.id,
      "--dir",
      "/checkout/.replica/learning",
      "--repository",
      operation.repositoryScope,
      "--solo-store",
      soloStoreKey,
    ])
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: "succeeded" }))
  })

  it("keeps a legacy operation pending when its original scope is unknown", async () => {
    const finish = vi.fn()
    const runCommand = vi.fn()
    await expect(
      reconcileLearningDecisionOperation(
        { ...operation, repositoryScope: null },
        {
          prepare: vi.fn(),
          finish,
          runCommand,
          withLock: (run) => run(new AbortController().signal),
        },
      ),
    ).rejects.toThrow("original learning decision scope")
    expect(runCommand).not.toHaveBeenCalled()
    expect(finish).not.toHaveBeenCalled()
  })

  it("records failure after an interrupted command left the proposal undecided", async () => {
    const finish = vi.fn().mockResolvedValue(undefined)

    await reconcileLearningDecisionOperation(operation, {
      finish,
      prepare: vi.fn().mockResolvedValue({
        directory: "/private/store",
        repositoryScope: "github.com/repositories/123",
        repositoryId: operation.repositoryId,
      }),
      runCommand: vi.fn().mockResolvedValue({ state: null }),
      withLock: async (run) => await run(new AbortController().signal),
    })

    expect(finish).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: operation.id,
        outcome: "failed",
        reason: "interrupted_or_failed",
      }),
    )
  })
  it("looks up the exact dismissal receipt in the originally pinned Solo store", async () => {
    const finish = vi.fn()
    const runCommand = vi.fn().mockResolvedValue({ state: "dismissed" })
    const key = `sha256:${"c".repeat(64)}`
    await reconcileLearningDecisionOperation(
      { ...operation, decision: "dismiss_update", proposalId: "upd_12345678", soloStoreKey: key },
      {
        finish,
        runCommand,
        prepare: vi.fn().mockResolvedValue({ directory: "/original" }),
        withLock: (run) => run(new AbortController().signal),
      },
    )
    expect(runCommand).toHaveBeenCalledWith(
      [
        "operation-status",
        operation.learningId,
        "--operation-id",
        operation.id,
        "--dismissal",
        "upd_12345678",
        "--dir",
        "/original",
        "--repository",
        operation.repositoryScope,
        "--solo-store",
        key,
      ],
      expect.anything(),
    )
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ outcome: "succeeded" }))
  })
})
