import { describe, expect, it, vi } from "vitest"

import { enqueueRecoverableJob } from "."

describe("enqueueRecoverableJob()", () => {
  it.each(["failed", "completed"])(
    "retries a retained %s job without replacing it",
    async (state) => {
      const remove = vi.fn().mockResolvedValue(undefined)
      const retry = vi.fn().mockResolvedValue(undefined)
      const existing = {
        getState: vi.fn().mockResolvedValue(state),
        remove,
        retry,
      }
      const add = vi.fn().mockResolvedValue({ id: "job-1" })
      const queue = { getJob: vi.fn().mockResolvedValue(existing), add }
      const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

      await expect(
        enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
      ).resolves.toBe(existing)

      expect(retry).toHaveBeenCalledWith(state, {
        resetAttemptsMade: true,
        resetAttemptsStarted: true,
      })
      expect(remove).not.toHaveBeenCalled()
      expect(add).not.toHaveBeenCalled()
    },
  )

  it("accepts work another producer already retried after a stale terminal-state read", async () => {
    const existing = {
      getState: vi.fn().mockResolvedValueOnce("failed").mockResolvedValue("waiting"),
      retry: vi.fn().mockRejectedValue(Object.assign(new Error("State changed"), { code: -3 })),
    }
    const queue = { getJob: vi.fn().mockResolvedValue(existing), add: vi.fn() }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
    ).resolves.toBe(existing)

    expect(queue.add).not.toHaveBeenCalled()
  })

  it("recovers a retained job removed by cleanup before retry", async () => {
    const existing = {
      getState: vi.fn().mockResolvedValue("completed"),
      retry: vi.fn().mockRejectedValue(Object.assign(new Error("Missing job"), { code: -1 })),
    }
    const replacement = { id: "job-1" }
    const queue = {
      getJob: vi.fn().mockResolvedValueOnce(existing).mockResolvedValue(null),
      add: vi.fn().mockResolvedValue(replacement),
    }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
    ).resolves.toBe(replacement)
    expect(queue.add).toHaveBeenCalledOnce()
  })

  it("enqueues work when retention removes the job between lookup and state read", async () => {
    const ghost = { getState: vi.fn().mockResolvedValue("unknown") }
    const replacement = { id: "job-1" }
    const queue = {
      getJob: vi.fn().mockResolvedValue(ghost),
      add: vi.fn().mockResolvedValue(replacement),
    }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
    ).resolves.toBe(replacement)

    expect(queue.add).toHaveBeenCalledExactlyOnceWith("test.job", { value: 1 }, { jobId: "job-1" })
  })

  it("propagates unrelated retry failures instead of replacing recoverable work", async () => {
    const failure = new Error("Database unavailable")
    const existing = {
      getState: vi.fn().mockResolvedValue("failed"),
      retry: vi.fn().mockRejectedValue(failure),
    }
    const queue = { getJob: vi.fn().mockResolvedValue(existing), add: vi.fn() }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
    ).rejects.toBe(failure)
    expect(queue.add).not.toHaveBeenCalled()
  })

  it("keeps an active job with the stable ID", async () => {
    const existing = {
      getState: vi.fn().mockResolvedValue("active"),
      remove: vi.fn(),
    }
    const add = vi.fn()
    const queue = { getJob: vi.fn().mockResolvedValue(existing), add }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1"),
    ).resolves.toBe(existing)
    expect(existing.remove).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("applies a dispatch priority when it re-enqueues work", async () => {
    const add = vi.fn().mockResolvedValue({ id: "job-1" })
    const queue = { getJob: vi.fn().mockResolvedValue(null), add }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1", {
      priority: 10,
    })

    expect(add).toHaveBeenCalledWith(
      "test.job",
      { value: 1 },
      expect.objectContaining({ jobId: "job-1", priority: 10 }),
    )
  })

  it("updates a retained waiting job to the requested dispatch priority", async () => {
    const changePriority = vi.fn().mockResolvedValue(undefined)
    const existing = {
      changePriority,
      getState: vi.fn().mockResolvedValue("waiting"),
      remove: vi.fn(),
    }
    const add = vi.fn()
    const queue = { getJob: vi.fn().mockResolvedValue(existing), add }
    const definition = { name: "test.job", schema: { parse: (value: unknown) => value } }

    await expect(
      enqueueRecoverableJob(queue as never, definition as never, { value: 1 }, "job-1", {
        priority: 10,
      }),
    ).resolves.toBe(existing)

    expect(changePriority).toHaveBeenCalledWith({ priority: 10 })
    expect(add).not.toHaveBeenCalled()
  })
})
