import { once } from "node:events"
import { Client } from "pg"
import { describe, expect, it, vi } from "vitest"

import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { deferred } from "../../../../test/ws/deferred"

import { withLearningExecutionLock } from "."

describe("withLearningExecutionLock()", () => {
  it("does not enter a competing learning operation while the lock is held", async () => {
    const databaseUrl = getDatabaseUrl()
    const entered = deferred<void>()
    const finish = deferred<void>()
    const first = withLearningExecutionLock({
      databaseUrl,
      run: async () => {
        entered.resolve()
        await finish.promise
      },
    })
    void first.catch(() => {})

    try {
      await Promise.race([entered.promise, first])
      const competingOperation = vi.fn(async () => {})

      await expect(
        withLearningExecutionLock({ databaseUrl, run: competingOperation }),
      ).rejects.toThrow(/another learning operation.*running/i)
      expect(competingOperation).not.toHaveBeenCalled()
    } finally {
      finish.resolve()
      await first
    }
  })

  it("reports a held repository authority lock as busy instead of waiting when failing fast", async () => {
    const databaseUrl = getDatabaseUrl()
    const holder = new Client({ connectionString: databaseUrl })
    await holder.connect()
    try {
      await holder.query("SELECT pg_advisory_lock(1919242348, 3)")
      const operation = vi.fn(async () => {})
      await expect(
        withLearningExecutionLock({ databaseUrl, failFast: true, run: operation }),
      ).rejects.toThrow(/another learning operation.*running/i)
      expect(operation).not.toHaveBeenCalled()
    } finally {
      await holder.end()
    }
  })

  it("releases the lock after a learning operation fails", async () => {
    const databaseUrl = getDatabaseUrl()
    const failure = new Error("Learning operation failed")

    await expect(
      withLearningExecutionLock({
        databaseUrl,
        run: () => Promise.reject(failure),
      }),
    ).rejects.toBe(failure)

    const retry = vi.fn(async () => {})
    await withLearningExecutionLock({ databaseUrl, run: retry })
    expect(retry).toHaveBeenCalledOnce()
  })

  it("holds repository authority changes until the learning mutation finishes", async () => {
    const databaseUrl = getDatabaseUrl()
    const entered = deferred<void>()
    const finish = deferred<void>()
    const authorityChange = new Client({ connectionString: databaseUrl })
    await authorityChange.connect()
    const learning = withLearningExecutionLock({
      databaseUrl,
      run: async () => {
        entered.resolve()
        await finish.promise
      },
    })

    void learning.catch(() => {})

    try {
      await Promise.race([entered.promise, learning])
      await authorityChange.query("BEGIN")
      const blocked = await authorityChange.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(1919242348, 3) AS locked",
      )
      expect(blocked.rows).toEqual([{ locked: false }])

      finish.resolve()
      await learning
      const released = await authorityChange.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(1919242348, 3) AS locked",
      )
      expect(released.rows).toEqual([{ locked: true }])
      await authorityChange.query("ROLLBACK")
    } finally {
      finish.resolve()
      await learning.catch(() => {})
      await authorityChange.query("ROLLBACK").catch(() => {})
      await authorityChange.end()
    }
  })

  it.each([
    {
      protectSessionAuthority: false,
      available: true,
      name: "allows session changes during a run",
    },
    {
      protectSessionAuthority: true,
      available: false,
      name: "blocks session changes during a decision",
    },
  ])("$name", async ({ protectSessionAuthority, available }) => {
    const databaseUrl = getDatabaseUrl()
    const entered = deferred<void>()
    const finish = deferred<void>()
    const authorityChange = new Client({ connectionString: databaseUrl })
    await authorityChange.connect()
    const learning = withLearningExecutionLock({
      databaseUrl,
      protectSessionAuthority,
      run: async () => {
        entered.resolve()
        await finish.promise
      },
    })
    void learning.catch(() => {})

    try {
      await Promise.race([entered.promise, learning])
      await authorityChange.query("BEGIN")
      const result = await authorityChange.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(1919242348, 4) AS locked",
      )
      expect(result.rows).toEqual([{ locked: available }])
      await authorityChange.query("ROLLBACK")
    } finally {
      finish.resolve()
      await learning
      await authorityChange.query("ROLLBACK").catch(() => {})
      await authorityChange.end()
    }
  })

  it("allows repository authority changes while a long learning phase runs", async () => {
    const databaseUrl = getDatabaseUrl()
    const entered = deferred<void>()
    const finishPhase = deferred<void>()
    const resumed = deferred<void>()
    const finishRun = deferred<void>()
    const authorityChange = new Client({ connectionString: databaseUrl })
    await authorityChange.connect()
    const learning = withLearningExecutionLock({
      databaseUrl,
      run: async (_signal, { runWithoutRepositoryAuthorityLock }) => {
        await runWithoutRepositoryAuthorityLock(async () => {
          entered.resolve()
          await finishPhase.promise
        })
        resumed.resolve()
        await finishRun.promise
      },
    })
    void learning.catch(() => {})

    try {
      await Promise.race([entered.promise, learning])
      await authorityChange.query("BEGIN")
      const available = await authorityChange.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(1919242348, 3) AS locked",
      )
      expect(available.rows).toEqual([{ locked: true }])
      await authorityChange.query("ROLLBACK")

      finishPhase.resolve()
      await Promise.race([resumed.promise, learning])
      await authorityChange.query("BEGIN")
      const protectedAgain = await authorityChange.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_xact_lock(1919242348, 3) AS locked",
      )
      expect(protectedAgain.rows).toEqual([{ locked: false }])
      await authorityChange.query("ROLLBACK")
    } finally {
      finishPhase.resolve()
      finishRun.resolve()
      await learning
      await authorityChange.query("ROLLBACK").catch(() => {})
      await authorityChange.end()
    }
  })

  it("aborts the learning operation on lock connection loss before rejecting", async () => {
    const databaseUrl = getDatabaseUrl()
    const connection = new Client({ connectionString: databaseUrl })
    await connection.connect()
    const entered = deferred<AbortSignal>()
    const cleanup = deferred<void>()
    const controller = new AbortController()
    let cleanupStarted = false
    let cleanedUp = false
    let settled = false
    const running = withLearningExecutionLock({
      databaseUrl,
      signal: controller.signal,
      run: async (signal) => {
        entered.resolve(signal)
        await once(signal, "abort")
        cleanupStarted = true
        await cleanup.promise
        cleanedUp = true
      },
    })
    void running.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )

    try {
      const signal = await Promise.race([
        entered.promise,
        running.then(() => {
          throw new Error("Learning operation returned before it started")
        }),
      ])
      const result = await connection.query<{ terminated: boolean }>(
        `SELECT pg_terminate_backend(pid) AS terminated
         FROM pg_locks
         WHERE locktype = 'advisory' AND classid = 1919242348 AND objid = 2
           AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND granted AND pid <> pg_backend_pid()`,
      )
      expect(result.rows).toEqual([{ terminated: true }])
      await vi.waitFor(() => {
        expect(signal.aborted).toBe(true)
        expect(cleanupStarted).toBe(true)
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(settled).toBe(false)
      expect(cleanedUp).toBe(false)

      cleanup.resolve()
      await expect(running).rejects.toThrow(/learning execution lock connection/i)
      await expect(running).rejects.not.toThrow(databaseUrl)
      expect(cleanedUp).toBe(true)
    } finally {
      controller.abort()
      cleanup.resolve()
      await running.catch(() => {})
      await connection.end()
    }
  })
})
