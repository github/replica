import { randomUUID } from "node:crypto"

import { describe, expect, it, vi } from "vitest"

import { deferred } from "../../../../test/ws/deferred"
import type { GitHubWebhookDeliveryAttempt } from "../../../integrations/github/create-github-webhook-deliveries-client/types.ts"
import { prisma } from "../../../integrations/prisma/index.ts"
import { claimGitHubWebhookRecoveryCheckpoint } from "../../../repositories/github-webhook-recovery-checkpoints/claim-github-webhook-recovery-checkpoint"
import type { GitHubWebhookRecoveryDependencies, GitHubWebhookRecoveryLease } from "../types.ts"
import { redeliverGitHubWebhookDeliveries } from "../redeliver-github-webhook-deliveries"
import { recoverGitHubWebhookDeliveries } from "./index.ts"

const minute = 60 * 1_000
const day = 24 * 60 * minute
const appId = "123"
const installationId = "456"
let deliveryId = 1

function delivery(fields: Partial<GitHubWebhookDeliveryAttempt> = {}) {
  return {
    id: deliveryId++,
    guid: randomUUID(),
    deliveredAt: new Date(),
    statusCode: 502,
    event: "workflow_job",
    installationId: Number(installationId),
    ...fields,
  } satisfies GitHubWebhookDeliveryAttempt
}

function dependencies(
  pages: GitHubWebhookDeliveryAttempt[][],
  {
    now = () => new Date(),
    redeliver = () => Promise.resolve("requested" as const),
  }: Partial<Pick<GitHubWebhookRecoveryDependencies, "now" | "redeliver">> = {},
) {
  return {
    appId,
    database: prisma,
    installationId,
    listDeliveries: vi.fn<GitHubWebhookRecoveryDependencies["listDeliveries"]>((cursor) => {
      const index = cursor ? Number(cursor) : 0
      return Promise.resolve({
        deliveries: pages[index] ?? [],
        nextCursor: index + 1 < pages.length ? String(index + 1) : null,
      })
    }),
    logger: { error: vi.fn(), warn: vi.fn() },
    now,
    redeliver: vi.fn(redeliver),
  }
}

async function redelivery(id: string) {
  return await prisma.gitHubWebhookRedelivery.findUnique({ where: { id } })
}

function lease(renew: GitHubWebhookRecoveryLease["renew"]): GitHubWebhookRecoveryLease {
  return {
    renew,
    runWhileHeld: (run) =>
      prisma.$transaction(async (transaction) => {
        if (!(await renew())) return { held: false }
        return { held: true, value: await run(transaction) }
      }),
  }
}

describe("recoverGitHubWebhookDeliveries", () => {
  it("retains a large delivery ID through database storage, claiming, and redelivery", async () => {
    const missed = delivery({ id: "9007199254740993" })
    const recovery = dependencies([[missed]])
    await recoverGitHubWebhookDeliveries(recovery)
    expect(recovery.redeliver).toHaveBeenCalledWith("9007199254740993")
    expect(await redelivery(missed.guid)).toMatchObject({
      githubDeliveryId: 9007199254740993n,
      state: "waiting",
      attempts: 1,
    })
  })

  it("redelivers only missed deliveries the Hub can still handle", async () => {
    const missed = delivery()
    const timedOut = delivery({ statusCode: 0, event: "installation" })
    const branchDeleted = delivery({ event: "delete" })
    const deletedByPush = delivery({ event: "push" })
    const unauthorized = delivery({ statusCode: 401, event: "installation" })
    const forbidden = delivery({ statusCode: 403, event: "installation_repositories" })
    const notFound = delivery({ statusCode: 404, event: "organization" })
    const laterDelivered = delivery()
    const received = delivery({ statusCode: 403, event: "installation" })
    const ignored = [
      delivery({ statusCode: 400 }),
      delivery({ event: "check_run" }),
      delivery({ installationId: 999 }),
      delivery({ deliveredAt: new Date(Date.now() - 3 * day - minute) }),
      delivery({ guid: "not-a-uuid" }),
    ]
    await prisma.gitHubWebhookDelivery.create({
      data: { id: received.guid, event: received.event, payloadDigest: "a".repeat(64) },
    })
    const recovery = dependencies([
      [{ ...laterDelivered, id: deliveryId++, statusCode: 200 }],
      [
        missed,
        timedOut,
        branchDeleted,
        deletedByPush,
        unauthorized,
        forbidden,
        notFound,
        laterDelivered,
        received,
        ...ignored,
      ],
    ])

    await expect(recoverGitHubWebhookDeliveries(recovery)).resolves.toBe(true)

    expect(recovery.redeliver.mock.calls.map(([id]) => id).sort()).toEqual(
      [
        missed.id,
        timedOut.id,
        branchDeleted.id,
        deletedByPush.id,
        unauthorized.id,
        forbidden.id,
        notFound.id,
      ].sort(),
    )
    expect(await prisma.gitHubWebhookRedelivery.count()).toBe(7)
    expect(await redelivery(missed.guid)).toMatchObject({ state: "waiting", attempts: 1 })
    for (const failed of [unauthorized, forbidden, notFound]) {
      expect(await redelivery(failed.guid)).toMatchObject({ state: "waiting", attempts: 1 })
    }
  })

  it("settles a redelivery once the Hub receives it and does not request it again", async () => {
    const missed = delivery()
    let now = new Date()
    const recovery = dependencies([[missed]], { now: () => now })
    await recoverGitHubWebhookDeliveries(recovery)
    await prisma.gitHubWebhookDelivery.create({
      data: { id: missed.guid, event: "workflow_job", payloadDigest: "a".repeat(64) },
    })

    now = new Date(now.getTime() + 2 * minute)
    await recoverGitHubWebhookDeliveries(recovery)

    expect(recovery.redeliver).toHaveBeenCalledOnce()
    expect(await redelivery(missed.guid)).toMatchObject({ state: "succeeded", attempts: 1 })
  })

  it("backs off between attempts and gives up at expiry or the attempt limit", async () => {
    const start = new Date()
    let now = start
    const unavailable = delivery()
    const expiring = delivery({ deliveredAt: new Date(start.getTime() - 3 * day + minute) })
    const exhausted = delivery()
    const recovery = dependencies([[unavailable, expiring]], {
      now: () => now,
      redeliver: (id) => Promise.resolve(id === unavailable.id ? "unavailable" : "requested"),
    })
    await prisma.gitHubWebhookRedelivery.create({
      data: {
        id: exhausted.guid,
        githubDeliveryId: BigInt(exhausted.id),
        event: "workflow_job",
        state: "waiting",
        attempts: 12,
        retryAt: start,
        expiresAt: new Date(start.getTime() + day),
      },
    })

    await recoverGitHubWebhookDeliveries(recovery)
    expect(await redelivery(unavailable.guid)).toMatchObject({
      state: "waiting",
      attempts: 1,
      failureCode: "remote_unavailable",
      retryAt: new Date(start.getTime() + minute),
    })
    expect(await redelivery(exhausted.guid)).toMatchObject({
      state: "failed",
      failureCode: "attempts_exhausted",
    })

    now = new Date(start.getTime() + 30 * 1_000)
    await recoverGitHubWebhookDeliveries(recovery)
    expect(recovery.redeliver).toHaveBeenCalledTimes(2)

    now = new Date(start.getTime() + 2 * minute)
    await recoverGitHubWebhookDeliveries(recovery)
    expect(await redelivery(expiring.guid)).toMatchObject({
      state: "failed",
      failureCode: "window_expired",
    })
    expect(await redelivery(unavailable.guid)).toMatchObject({
      attempts: 2,
      retryAt: new Date(now.getTime() + 2 * minute),
    })
  })

  it("settles an abandoned final request without sending another while retrying lower attempts", async () => {
    const now = new Date()
    const exhausted = delivery()
    const retryable = delivery()
    const received = delivery()
    for (const [attempt, attempts] of [
      [exhausted, 12],
      [retryable, 10],
      [received, 12],
    ] as const) {
      await prisma.gitHubWebhookRedelivery.create({
        data: {
          id: attempt.guid,
          githubDeliveryId: BigInt(attempt.id),
          event: attempt.event,
          state: "requesting",
          attempts,
          retryAt: new Date(now.getTime() + minute),
          expiresAt: new Date(now.getTime() + day),
          updatedAt: new Date(now.getTime() - 6 * minute),
        },
      })
    }
    await prisma.gitHubWebhookDelivery.create({
      data: { id: received.guid, event: received.event, payloadDigest: "a".repeat(64) },
    })
    const recovery = dependencies([], { now: () => now })

    await recoverGitHubWebhookDeliveries(recovery)

    expect(recovery.redeliver.mock.calls.map(([id]) => id)).toEqual([retryable.id])
    expect(await redelivery(exhausted.guid)).toMatchObject({
      state: "failed",
      attempts: 12,
      failureCode: "attempts_exhausted",
    })
    expect(await redelivery(retryable.guid)).toMatchObject({ state: "waiting", attempts: 11 })
    expect(await redelivery(received.guid)).toMatchObject({ state: "succeeded", attempts: 12 })
  })

  it("skips the run while another worker holds the lease", async () => {
    await prisma.gitHubWebhookRecoveryCheckpoint.create({
      data: { appId, leaseId: randomUUID(), leaseExpiresAt: new Date(Date.now() + minute) },
    })
    const recovery = dependencies([[delivery()]])

    await expect(recoverGitHubWebhookDeliveries(recovery)).resolves.toBe(false)
    expect(recovery.listDeliveries).not.toHaveBeenCalled()
  })

  it("stops multi-batch settlement after losing the lease without claiming due work", async () => {
    const now = new Date()
    const attempts = Array.from({ length: 501 }, () => delivery())
    const lastRetry = attempts[500]!
    await prisma.gitHubWebhookRedelivery.createMany({
      data: attempts.map((attempt) => ({
        id: attempt.guid,
        githubDeliveryId: BigInt(attempt.id),
        event: attempt.event,
        state: "waiting",
        attempts: attempt === lastRetry ? 11 : 0,
        retryAt: now,
        expiresAt: new Date(now.getTime() + day),
      })),
    })
    const recovery = dependencies([], { now: () => now })
    const readBatch = vi.spyOn(prisma.gitHubWebhookRedelivery, "findMany")
    const renew = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false)

    await expect(redeliverGitHubWebhookDeliveries(recovery, lease(renew), [])).resolves.toBe(false)

    expect(readBatch).toHaveBeenCalledOnce()
    expect(recovery.redeliver).not.toHaveBeenCalled()
    expect(await prisma.gitHubWebhookRedelivery.count({ where: { attempts: { gt: 0 } } })).toBe(1)
    expect(await redelivery(lastRetry.guid)).toMatchObject({ state: "waiting", attempts: 11 })
  })

  it("does not claim the last retry after losing the lease at the end of settlement", async () => {
    const now = new Date()
    const lastRetry = delivery()
    await prisma.gitHubWebhookRedelivery.create({
      data: {
        id: lastRetry.guid,
        githubDeliveryId: BigInt(lastRetry.id),
        event: lastRetry.event,
        state: "waiting",
        attempts: 11,
        retryAt: now,
        expiresAt: new Date(now.getTime() + day),
      },
    })
    const recovery = dependencies([], { now: () => now })
    const updates = vi.spyOn(prisma.gitHubWebhookRedelivery, "updateMany")
    function renew() {
      return Promise.resolve(
        !updates.mock.calls.some(([query]) => query.data.failureCode === "attempts_exhausted"),
      )
    }

    await expect(redeliverGitHubWebhookDeliveries(recovery, lease(renew), [])).resolves.toBe(false)

    expect(recovery.redeliver).not.toHaveBeenCalled()
    expect(await redelivery(lastRetry.guid)).toMatchObject({ state: "waiting", attempts: 11 })
  })

  it("does not claim the last retry when another worker takes over before the claim transaction", async () => {
    let now = new Date()
    const lastRetry = delivery()
    const nextLeaseId = randomUUID()
    await prisma.gitHubWebhookRedelivery.create({
      data: {
        id: lastRetry.guid,
        githubDeliveryId: BigInt(lastRetry.id),
        event: lastRetry.event,
        state: "waiting",
        attempts: 11,
        retryAt: now,
        expiresAt: new Date(now.getTime() + day),
      },
    })
    const firstWorker = dependencies([], { now: () => now })
    const executeTransaction = prisma.$transaction.bind(prisma)
    let transferred = false
    vi.spyOn(prisma, "$transaction").mockImplementation(async (run, options) => {
      const checkpoint = await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({
        where: { appId },
      })
      expect(checkpoint.leaseId).not.toBeNull()
      expect(checkpoint.leaseExpiresAt!.getTime()).toBeGreaterThan(now.getTime())
      now = new Date(checkpoint.leaseExpiresAt!.getTime() + 1)
      await expect(
        claimGitHubWebhookRecoveryCheckpoint(prisma, {
          appId,
          leaseId: nextLeaseId,
          leaseExpiresAt: new Date(now.getTime() + minute),
          now,
        }),
      ).resolves.not.toBeNull()
      transferred = true
      const result = await executeTransaction(run, options)
      expect(await redelivery(lastRetry.guid)).toMatchObject({ state: "waiting", attempts: 11 })
      return result
    })

    await recoverGitHubWebhookDeliveries(firstWorker)

    expect(transferred).toBe(true)
    expect(firstWorker.redeliver).not.toHaveBeenCalled()
    expect(await redelivery(lastRetry.guid)).toMatchObject({ state: "waiting", attempts: 11 })
    expect(
      await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({ where: { appId } }),
    ).toMatchObject({ leaseId: nextLeaseId })
  })

  it.each([1, 11])(
    "holds the claim lock and lets a successor recover an unsent reservation with %i previous attempts",
    async (previousAttempts) => {
      let now = new Date()
      const lastRetry = delivery()
      await prisma.gitHubWebhookRedelivery.create({
        data: {
          id: lastRetry.guid,
          githubDeliveryId: BigInt(lastRetry.id),
          event: lastRetry.event,
          state: "waiting",
          attempts: previousAttempts,
          retryAt: now,
          expiresAt: new Date(now.getTime() + day),
        },
      })
      const firstWorker = dependencies([], { now: () => now })
      const locked = deferred<void>()
      const finishClaim = deferred<void>()
      const committed = deferred<void>()
      const resumeWorker = deferred<void>()
      const executeTransaction = prisma.$transaction.bind(prisma)
      const claimTransaction = vi
        .spyOn(prisma, "$transaction")
        .mockImplementation(async (run, options) => {
          const result = await executeTransaction(async (transaction) => {
            const updateMany = transaction.gitHubWebhookRedelivery.updateMany.bind(
              transaction.gitHubWebhookRedelivery,
            )
            vi.spyOn(transaction.gitHubWebhookRedelivery, "updateMany").mockImplementation(
              (query) =>
                updateMany(query).then(async (update) => {
                  if (query.data.state === "requesting" && update.count === 1) {
                    locked.resolve()
                    await finishClaim.promise
                  }
                  return update
                }) as ReturnType<typeof updateMany>,
            )
            return run(transaction)
          }, options)
          committed.resolve()
          await resumeWorker.promise
          return result
        })
      const recovery = recoverGitHubWebhookDeliveries(firstWorker)

      try {
        await Promise.race([
          locked.promise,
          recovery.then(() => {
            throw new Error("Recovery ended before locking the checkpoint")
          }),
        ])
        const checkpoint = await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({
          where: { appId },
        })
        expect(checkpoint.leaseId).not.toBeNull()
        now = new Date(checkpoint.leaseExpiresAt!.getTime() + 1)
        const takeover = {
          appId,
          leaseId: randomUUID(),
          leaseExpiresAt: new Date(now.getTime() + minute),
          now,
        }

        await expect(
          executeTransaction(async (transaction) => {
            await transaction.$executeRaw`SET LOCAL lock_timeout = '250ms'`
            return claimGitHubWebhookRecoveryCheckpoint(transaction, takeover)
          }),
        ).rejects.toThrow(/lock timeout/i)
        expect(
          await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({ where: { appId } }),
        ).toMatchObject({ leaseId: checkpoint.leaseId })
        expect(await redelivery(lastRetry.guid)).toMatchObject({
          state: "waiting",
          attempts: previousAttempts,
        })
        expect(firstWorker.redeliver).not.toHaveBeenCalled()

        finishClaim.resolve()
        await Promise.race([
          committed.promise,
          recovery.then(() => {
            throw new Error("Recovery ended before committing the claim")
          }),
        ])
        claimTransaction.mockRestore()
        now = new Date(now.getTime() + 30_000)
        const nextWorker = dependencies([], { now: () => now })
        await expect(recoverGitHubWebhookDeliveries(nextWorker)).resolves.toBe(true)
        expect(nextWorker.redeliver).toHaveBeenCalledExactlyOnceWith(lastRetry.id)
        expect(firstWorker.redeliver).not.toHaveBeenCalled()
        const successorState = await redelivery(lastRetry.guid)
        expect(successorState).toMatchObject({
          state: "waiting",
          attempts: previousAttempts + 1,
          failureCode: null,
        })
        resumeWorker.resolve()
        await recovery
        expect(firstWorker.redeliver).not.toHaveBeenCalled()
        expect(await redelivery(lastRetry.guid)).toEqual(successorState)
      } finally {
        finishClaim.resolve()
        resumeWorker.resolve()
        await recovery
      }
    },
  )

  it.each([1, 11])(
    "releases an unsent claim after lease takeover with %i previous attempts",
    async (previousAttempts) => {
      let now = new Date()
      const missed = delivery()
      const nextLeaseId = randomUUID()
      await prisma.gitHubWebhookRedelivery.create({
        data: {
          id: missed.guid,
          githubDeliveryId: BigInt(missed.id),
          event: missed.event,
          state: "waiting",
          attempts: previousAttempts,
          retryAt: new Date(now.getTime() - minute),
          expiresAt: new Date(now.getTime() + day),
        },
      })
      const firstWorker = dependencies([], { now: () => now })
      const executeTransaction = prisma.$transaction.bind(prisma)
      let transferred = false
      const claim = vi.spyOn(prisma, "$transaction").mockImplementation(async (run, options) => {
        const result = await executeTransaction(run, options)
        if (!transferred) {
          const checkpoint = await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({
            where: { appId },
          })
          expect(checkpoint.leaseId).not.toBeNull()
          expect(checkpoint.leaseExpiresAt!.getTime()).toBeGreaterThan(now.getTime())
          expect(await redelivery(missed.guid)).toMatchObject({
            state: "requesting",
            attempts: previousAttempts,
          })
          now = new Date(checkpoint.leaseExpiresAt!.getTime() + 1)
          await expect(
            claimGitHubWebhookRecoveryCheckpoint(prisma, {
              appId,
              leaseId: nextLeaseId,
              leaseExpiresAt: new Date(now.getTime() + minute),
              now,
            }),
          ).resolves.not.toBeNull()
          transferred = true
        }
        return result
      })

      await recoverGitHubWebhookDeliveries(firstWorker)

      expect(transferred).toBe(true)
      expect(firstWorker.redeliver).not.toHaveBeenCalled()
      const released = await redelivery(missed.guid)
      expect(released).toMatchObject({
        state: "waiting",
        attempts: previousAttempts,
      })
      expect(released!.retryAt.getTime()).toBeLessThanOrEqual(now.getTime())
      expect(
        await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({ where: { appId } }),
      ).toMatchObject({ leaseId: nextLeaseId })

      claim.mockRestore()
      const nextWorker = dependencies([], { now: () => now })
      const nextLease = lease(
        async () =>
          (await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({ where: { appId } }))
            .leaseId === nextLeaseId,
      )
      await expect(redeliverGitHubWebhookDeliveries(nextWorker, nextLease, [])).resolves.toBe(true)
      expect(nextWorker.redeliver).toHaveBeenCalledExactlyOnceWith(missed.id)
      expect(await redelivery(missed.guid)).toMatchObject({
        state: "waiting",
        attempts: previousAttempts + 1,
      })
    },
  )

  it("does not claim a second delivery after the lease is lost while sending the first", async () => {
    const now = new Date()
    const first = delivery()
    const lastRetry = delivery()
    await prisma.gitHubWebhookRedelivery.createMany({
      data: [first, lastRetry].map((attempt, index) => ({
        id: attempt.guid,
        githubDeliveryId: BigInt(attempt.id),
        event: attempt.event,
        state: "waiting",
        attempts: index === 1 ? 11 : 0,
        retryAt: new Date(now.getTime() - (2 - index) * minute),
        expiresAt: new Date(now.getTime() + day),
      })),
    })
    let hasLease = true
    const recovery = dependencies([], {
      now: () => now,
      redeliver: () => {
        hasLease = false
        return Promise.resolve("requested")
      },
    })

    await expect(
      redeliverGitHubWebhookDeliveries(
        recovery,
        lease(() => Promise.resolve(hasLease)),
        [],
      ),
    ).resolves.toBe(false)

    expect(recovery.redeliver).toHaveBeenCalledExactlyOnceWith(first.id)
    expect(await redelivery(first.guid)).toMatchObject({ state: "waiting", attempts: 1 })
    expect(await redelivery(lastRetry.guid)).toMatchObject({ state: "waiting", attempts: 11 })
  })

  it("counts a stale in-flight request and does not let its late result replace the successor", async () => {
    let now = new Date()
    const missed = delivery()
    await prisma.gitHubWebhookRedelivery.create({
      data: {
        id: missed.guid,
        githubDeliveryId: BigInt(missed.id),
        event: missed.event,
        state: "waiting",
        attempts: 1,
        retryAt: now,
        expiresAt: new Date(now.getTime() + day),
      },
    })
    const started = deferred<void>()
    const finish = deferred<"requested">()
    const firstWorker = dependencies([], {
      now: () => now,
      redeliver: () => {
        started.resolve()
        return finish.promise
      },
    })
    const recovery = recoverGitHubWebhookDeliveries(firstWorker)
    try {
      await Promise.race([
        started.promise,
        recovery.then(() => {
          throw new Error("Recovery ended before dispatch")
        }),
      ])
      expect(await redelivery(missed.guid)).toMatchObject({ state: "requesting", attempts: 2 })
      const checkpoint = await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({
        where: { appId },
      })
      now = new Date(checkpoint.leaseExpiresAt!.getTime() + 30_000)
      const nextWorker = dependencies([], { now: () => now })
      await expect(recoverGitHubWebhookDeliveries(nextWorker)).resolves.toBe(true)
      expect(nextWorker.redeliver).toHaveBeenCalledExactlyOnceWith(missed.id)
      const successorState = await redelivery(missed.guid)
      expect(successorState).toMatchObject({ state: "waiting", attempts: 3 })
      finish.resolve("requested")
      await recovery
      expect(firstWorker.redeliver).toHaveBeenCalledExactlyOnceWith(missed.id)
      expect(await redelivery(missed.guid)).toEqual(successorState)
    } finally {
      finish.resolve("requested")
      await recovery
    }
  })

  it("sends a successor's final reservation even if the previous request finishes late", async () => {
    let now = new Date()
    const missed = delivery()
    const expiresAt = new Date(now.getTime() + 30 * minute)
    await prisma.gitHubWebhookRedelivery.create({
      data: {
        id: missed.guid,
        githubDeliveryId: BigInt(missed.id),
        event: missed.event,
        state: "waiting",
        attempts: 10,
        retryAt: now,
        expiresAt,
      },
    })
    const started = deferred<void>()
    const oldResult = deferred<"requested">()
    const firstWorker = dependencies([], {
      now: () => now,
      redeliver: () => {
        started.resolve()
        return oldResult.promise
      },
    })
    const firstRecovery = recoverGitHubWebhookDeliveries(firstWorker)
    const reserved = deferred<void>()
    const resume = deferred<void>()
    let successorRecovery: Promise<boolean> | undefined
    let restoreTransaction: (() => void) | undefined
    try {
      await Promise.race([
        started.promise,
        firstRecovery.then(() => {
          throw new Error("Recovery ended before dispatch")
        }),
      ])
      expect(await redelivery(missed.guid)).toMatchObject({ state: "requesting", attempts: 11 })
      const checkpoint = await prisma.gitHubWebhookRecoveryCheckpoint.findUniqueOrThrow({
        where: { appId },
      })
      now = new Date(checkpoint.leaseExpiresAt!.getTime() + 30_000)
      expect(new Date(now.getTime() + 60 * minute).getTime()).toBeGreaterThan(expiresAt.getTime())

      const executeTransaction = prisma.$transaction.bind(prisma)
      let paused = false
      const spy = vi.spyOn(prisma, "$transaction").mockImplementation(async (run, options) => {
        const result = await executeTransaction(run, options)
        if (!paused) {
          paused = true
          reserved.resolve()
          await resume.promise
        }
        return result
      })
      restoreTransaction = () => spy.mockRestore()
      const successor = dependencies([], { now: () => now })
      successorRecovery = recoverGitHubWebhookDeliveries(successor)
      await Promise.race([
        reserved.promise,
        successorRecovery.then(() => {
          throw new Error("Successor ended before reserving work")
        }),
      ])
      const reservation = await redelivery(missed.guid)
      expect(reservation).toMatchObject({
        state: "requesting",
        attempts: 11,
      })
      expect(typeof reservation?.reservationId).toBe("string")
      expect(successor.redeliver).not.toHaveBeenCalled()

      oldResult.resolve("requested")
      await firstRecovery
      const afterOldResult = await redelivery(missed.guid)
      restoreTransaction?.()
      resume.resolve()
      await successorRecovery

      expect(firstWorker.redeliver).toHaveBeenCalledExactlyOnceWith(missed.id)
      expect(successor.redeliver).toHaveBeenCalledExactlyOnceWith(missed.id)
      expect(afterOldResult).toEqual(reservation)
      expect(await redelivery(missed.guid)).toMatchObject({
        state: "waiting",
        attempts: 12,
        failureCode: null,
        reservationId: null,
      })
    } finally {
      restoreTransaction?.()
      oldResult.resolve("requested")
      resume.resolve()
      await firstRecovery
      await successorRecovery
    }
  })

  it("resumes a scan from its cursor and stops at the previous scan", async () => {
    const start = new Date()
    let now = start
    const old = delivery({ deliveredAt: new Date(start.getTime() - day) })
    const pages = Array.from({ length: 12 }, () => [delivery({ statusCode: 200 })])
    const recovery = dependencies(pages, { now: () => now })

    await recoverGitHubWebhookDeliveries(recovery)
    expect(recovery.listDeliveries).toHaveBeenCalledTimes(10)
    expect(
      await prisma.gitHubWebhookRecoveryCheckpoint.findUnique({ where: { appId } }),
    ).toMatchObject({ cursor: "10", scanStartedAt: start, leaseId: null })

    now = new Date(start.getTime() + minute)
    await recoverGitHubWebhookDeliveries(recovery)
    expect(recovery.listDeliveries).toHaveBeenLastCalledWith("11")
    expect(
      await prisma.gitHubWebhookRecoveryCheckpoint.findUnique({ where: { appId } }),
    ).toMatchObject({ cursor: null, lastCompletedScanStartedAt: start })

    pages.splice(0, pages.length, [delivery({ statusCode: 200 })], [old], [delivery()])
    recovery.listDeliveries.mockClear()
    now = new Date(start.getTime() + 2 * minute)
    await recoverGitHubWebhookDeliveries(recovery)
    expect(recovery.listDeliveries.mock.calls).toEqual([[null], ["1"]])
  })

  it("keeps redelivering recorded deliveries while GitHub cannot list deliveries", async () => {
    const missed = delivery()
    const recovery = dependencies([[missed]])
    await recoverGitHubWebhookDeliveries(recovery)
    await prisma.gitHubWebhookRedelivery.update({
      where: { id: missed.guid },
      data: { retryAt: new Date() },
    })
    recovery.listDeliveries.mockRejectedValueOnce(new Error("GitHub is down"))

    await recoverGitHubWebhookDeliveries(recovery)

    expect(recovery.redeliver).toHaveBeenCalledTimes(2)
    expect(recovery.logger.warn).toHaveBeenCalledOnce()
  })

  it("deletes settled redeliveries only after the retention period", async () => {
    const now = new Date()
    function row(state: "failed" | "succeeded" | "waiting", updatedAt: Date) {
      const attempt = delivery()
      return {
        id: attempt.guid,
        githubDeliveryId: BigInt(attempt.id),
        event: "workflow_job",
        state,
        retryAt: new Date(now.getTime() + day),
        expiresAt: new Date(now.getTime() + day),
        updatedAt,
      }
    }
    const old = new Date(now.getTime() - 31 * day)
    const rows = [
      row("succeeded", old),
      row("failed", old),
      row("succeeded", now),
      row("waiting", old),
    ]
    await prisma.gitHubWebhookRedelivery.createMany({ data: rows })

    await recoverGitHubWebhookDeliveries(dependencies([], { now: () => now }))

    const remaining = await prisma.gitHubWebhookRedelivery.findMany({ select: { id: true } })
    expect(remaining.map(({ id }) => id).sort()).toEqual([rows[2]!.id, rows[3]!.id].sort())
  })
})
