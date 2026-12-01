import { describe, expect, it, vi } from "vitest"

import { scheduleLearningRuns } from "."

type EnabledDependencies = Extract<
  Parameters<typeof scheduleLearningRuns>[0],
  { automaticEnabled: true }
>

function dependencies(overrides: Partial<EnabledDependencies> = {}): EnabledDependencies {
  return {
    automaticEnabled: true as const,
    copilotUsable: vi.fn().mockResolvedValue(true),
    deleteExpired: vi.fn().mockResolvedValue(undefined),
    listDue: vi.fn().mockResolvedValue([
      { id: "11111111-1111-4111-8111-111111111111", reviewCommentsDue: true },
      { id: "22222222-2222-4222-8222-222222222222", reviewCommentsDue: true },
    ]),
    capture: vi.fn().mockImplementation((repositoryId: string) =>
      Promise.resolve({
        digest: `sha256:${repositoryId}`,
        reviewActivitySnapshot: { [repositoryId]: 1 },
      }),
    ),
    create: vi
      .fn()
      .mockImplementation(({ repositoryId }: { repositoryId: string }) =>
        Promise.resolve({ run: { id: `run-${repositoryId}` }, created: true }),
      ),
    enqueue: vi.fn().mockResolvedValue(undefined),
    fail: vi.fn().mockResolvedValue(undefined),
    now: vi.fn(() => new Date("2026-11-18T10:00:00Z")),
    reportRepositoryFailure: vi.fn(),
    ...overrides,
  }
}

describe("scheduleLearningRuns()", () => {
  it("does not inspect or create runs when automatic scheduling is disabled", async () => {
    const deps = {
      automaticEnabled: false as const,
      deleteExpired: vi.fn().mockResolvedValue(undefined),
      now: vi.fn(() => new Date("2026-11-18T10:00:00Z")),
    }

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 0 })

    expect(deps.deleteExpired).toHaveBeenCalledWith(new Date("2026-08-20T10:00:00Z"))
  })

  it("does not create runs when Copilot is unavailable", async () => {
    const deps = dependencies({ copilotUsable: vi.fn().mockResolvedValue(false) })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 0 })

    expect(deps.deleteExpired).toHaveBeenCalledOnce()
    expect(deps.listDue).not.toHaveBeenCalled()
    expect(deps.create).not.toHaveBeenCalled()
  })

  it("captures due repositories in order and skips one made active during capture", async () => {
    const deps = dependencies({
      create: vi
        .fn()
        .mockResolvedValueOnce({
          run: { id: "run-11111111-1111-4111-8111-111111111111" },
          created: true,
        })
        .mockResolvedValueOnce({
          run: { id: "existing-user-run" },
          created: false,
        }),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.capture).toHaveBeenNthCalledWith(1, "11111111-1111-4111-8111-111111111111")
    expect(deps.capture).toHaveBeenNthCalledWith(2, "22222222-2222-4222-8222-222222222222")
    expect(deps.create).toHaveBeenNthCalledWith(1, {
      repositoryId: "11111111-1111-4111-8111-111111111111",
      scheduled: true,
      reviewCommentsDue: true,
      snapshotDigest: "sha256:11111111-1111-4111-8111-111111111111",
      reviewActivitySnapshot: { "11111111-1111-4111-8111-111111111111": 1 },
    })
    expect(deps.enqueue).toHaveBeenCalledTimes(1)
    expect(deps.enqueue).toHaveBeenCalledWith("run-11111111-1111-4111-8111-111111111111")
  })

  it("keeps enqueue failures visible and continues scheduling later repositories", async () => {
    const deps = dependencies({
      enqueue: vi
        .fn()
        .mockRejectedValueOnce(new Error("queue unavailable"))
        .mockResolvedValueOnce(undefined),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.fail).toHaveBeenCalledOnce()
    expect(vi.mocked(deps.fail).mock.calls[0]?.[0]).toBe("run-11111111-1111-4111-8111-111111111111")
    expect(deps.enqueue).toHaveBeenCalledTimes(2)
  })

  it("skips a repository that becomes unavailable before snapshot capture", async () => {
    const deps = dependencies({
      capture: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          digest: "sha256:available",
          reviewActivitySnapshot: { available: 1 },
        }),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.create).toHaveBeenCalledOnce()
    expect(deps.create).toHaveBeenCalledWith({
      repositoryId: "22222222-2222-4222-8222-222222222222",
      scheduled: true,
      reviewCommentsDue: true,
      snapshotDigest: "sha256:available",
      reviewActivitySnapshot: { available: 1 },
    })
  })

  it("skips a repository that becomes unavailable after snapshot capture", async () => {
    const deps = dependencies({
      create: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          run: { id: "run-22222222-2222-4222-8222-222222222222" },
          created: true,
        }),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.capture).toHaveBeenCalledTimes(2)
    expect(deps.enqueue).toHaveBeenCalledOnce()
    expect(deps.enqueue).toHaveBeenCalledWith("run-22222222-2222-4222-8222-222222222222")
  })

  it("reports a snapshot capture failure and continues with later repositories", async () => {
    const deps = dependencies({
      capture: vi
        .fn()
        .mockRejectedValueOnce(new TypeError("snapshot failed"))
        .mockResolvedValueOnce({
          digest: "sha256:available",
          reviewActivitySnapshot: { available: 1 },
        }),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.reportRepositoryFailure).toHaveBeenCalledWith({
      repositoryId: "11111111-1111-4111-8111-111111111111",
      errorType: "TypeError",
    })
    expect(deps.create).toHaveBeenCalledOnce()
    expect(deps.enqueue).toHaveBeenCalledWith("run-22222222-2222-4222-8222-222222222222")
  })

  it("reports a run creation failure and continues with later repositories", async () => {
    const deps = dependencies({
      create: vi
        .fn()
        .mockRejectedValueOnce(new Error("create failed"))
        .mockResolvedValueOnce({
          run: { id: "run-22222222-2222-4222-8222-222222222222" },
          created: true,
        }),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.reportRepositoryFailure).toHaveBeenCalledWith({
      repositoryId: "11111111-1111-4111-8111-111111111111",
      errorType: "Error",
    })
    expect(deps.capture).toHaveBeenCalledTimes(2)
    expect(deps.enqueue).toHaveBeenCalledWith("run-22222222-2222-4222-8222-222222222222")
  })

  it("bounds each automatic dispatch while preserving repository order", async () => {
    const repositories = Array.from({ length: 101 }, (_, index) => ({
      id: `repository-${index}`,
      reviewCommentsDue: true,
    }))
    const deps = dependencies({
      listDue: vi.fn().mockResolvedValue(repositories),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 100 })

    expect(deps.capture).toHaveBeenCalledTimes(100)
    expect(deps.capture).toHaveBeenNthCalledWith(1, "repository-0")
    expect(deps.capture).toHaveBeenNthCalledWith(100, "repository-99")
    expect(deps.capture).not.toHaveBeenCalledWith("repository-100")
  })

  it("schedules note-only work without capturing review comments", async () => {
    const deps = dependencies({
      listDue: vi.fn().mockResolvedValue([{ id: "notes-only", reviewCommentsDue: false }]),
    })

    await expect(scheduleLearningRuns(deps)).resolves.toEqual({ scheduled: 1 })

    expect(deps.capture).not.toHaveBeenCalled()
    expect(deps.create).toHaveBeenCalledWith({
      repositoryId: "notes-only",
      scheduled: true,
      reviewCommentsDue: false,
      snapshotDigest: null,
      reviewActivitySnapshot: {},
    })
  })
})
