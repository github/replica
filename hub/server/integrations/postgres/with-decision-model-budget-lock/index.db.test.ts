import { once } from "node:events"
import { randomUUID } from "node:crypto"
import { Client } from "pg"
import { describe, expect, it, vi } from "vitest"

import { getDatabaseUrl } from "../../../../test/database/get-database-url"
import { deferred } from "../../../../test/ws/deferred"
import { prisma } from "../../prisma"
import { tryLockDecisionModelBudget } from "../../../repositories/decision-model-configurations/try-lock-decision-model-budget"
import { withDecisionModelControlLock } from "../with-decision-model-control-lock"

import { withDecisionModelBudgetLock } from "."

describe("withDecisionModelBudgetLock()", () => {
  it("refuses the same repository without blocking other repositories or Hub control", async () => {
    const databaseUrl = getDatabaseUrl()
    const repositoryId = randomUUID()
    const entered = deferred<void>()
    const finish = deferred<void>()
    const first = withDecisionModelBudgetLock({
      databaseUrl,
      repositoryId,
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
        withDecisionModelBudgetLock({ databaseUrl, repositoryId, run: competingOperation }),
      ).rejects.toThrow(/another decision-model budget operation.*running/i)
      expect(competingOperation).not.toHaveBeenCalled()
      await expect(
        withDecisionModelBudgetLock({
          databaseUrl,
          repositoryId: randomUUID(),
          run: () => Promise.resolve("other repository"),
        }),
      ).resolves.toBe("other repository")
      await expect(
        withDecisionModelControlLock({ databaseUrl, run: () => Promise.resolve("control") }),
      ).resolves.toBe("control")
    } finally {
      finish.resolve()
      await first
    }
  })

  it.each([
    ["lowercase", "uppercase"],
    ["uppercase", "lowercase"],
  ])(
    "shares one repository lock between %s evaluation and %s reservation IDs",
    async (evaluationCase, reservationCase) => {
      const databaseUrl = getDatabaseUrl()
      const repositoryId = "abcdefab-cdef-4abc-8def-abcdefabcdef"
      const evaluationId =
        evaluationCase === "uppercase" ? repositoryId.toUpperCase() : repositoryId
      const reservationId =
        reservationCase === "uppercase" ? repositoryId.toUpperCase() : repositoryId
      const competingOperation = vi.fn(async () => {})

      await withDecisionModelBudgetLock({
        databaseUrl,
        repositoryId: evaluationId,
        run: async () => {
          await expect(
            withDecisionModelBudgetLock({
              databaseUrl,
              repositoryId: reservationId,
              run: competingOperation,
            }),
          ).rejects.toThrow(/another decision-model budget operation.*running/i)
          await expect(
            prisma.$transaction((transaction) =>
              tryLockDecisionModelBudget(transaction, reservationId),
            ),
          ).resolves.toBe(false)
        },
      })

      expect(competingOperation).not.toHaveBeenCalled()
    },
  )

  it("aborts the evaluation when its lock connection is lost", async () => {
    const databaseUrl = getDatabaseUrl()
    const repositoryId = randomUUID()
    const connection = new Client({ connectionString: databaseUrl })
    await connection.connect()
    const entered = deferred<AbortSignal>()
    const cleanup = deferred<void>()
    const running = withDecisionModelBudgetLock({
      databaseUrl,
      repositoryId,
      run: async (signal) => {
        entered.resolve(signal)
        await once(signal, "abort")
        await cleanup.promise
        throw new Error("The decision runtime request was cancelled.")
      },
    })

    try {
      const signal = await entered.promise
      const result = await connection.query<{ terminated: boolean }>(
        `SELECT pg_terminate_backend(pid) AS terminated
         FROM pg_locks
         WHERE locktype = 'advisory' AND classid = 1919242349
           AND objid = hashtext($1)::oid
           AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND granted AND pid <> pg_backend_pid()`,
        [repositoryId],
      )
      expect(result.rows).toEqual([{ terminated: true }])
      await vi.waitFor(() => expect(signal.aborted).toBe(true))
      cleanup.resolve()
      await expect(running).rejects.toThrow(/budget lock connection/i)
    } finally {
      cleanup.resolve()
      await running.catch(() => {})
      await connection.end()
    }
  })
})
