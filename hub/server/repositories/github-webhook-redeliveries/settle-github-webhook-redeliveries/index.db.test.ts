import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

import { prisma } from "../../../integrations/prisma"
import { settleGitHubWebhookRedeliveries } from "."

describe("settleGitHubWebhookRedeliveries()", () => {
  it("settles receipts and provider deliveries across bounded batches without skipping active work", async () => {
    const now = new Date("2026-01-02T00:00:00Z")
    const retryAt = new Date("2026-01-01T00:00:00Z")
    const expiresAt = new Date("2026-01-03T00:00:00Z")
    const receivedIds = Array.from({ length: 1_003 }, () => randomUUID())
    const deliveredIds = Array.from({ length: 503 }, () => randomUUID())
    const pendingId = randomUUID()
    const expiredId = randomUUID()
    const exhaustedId = randomUUID()
    const staleRequestId = randomUUID()
    await prisma.gitHubWebhookRedelivery.createMany({
      data: [
        ...receivedIds,
        ...deliveredIds,
        pendingId,
        expiredId,
        exhaustedId,
        staleRequestId,
      ].map((id, index) => ({
        id,
        githubDeliveryId: BigInt(index + 1),
        event: "repository",
        state:
          id === staleRequestId
            ? "requesting"
            : id === exhaustedId
              ? "waiting"
              : ("pending" as const),
        attempts: id === exhaustedId || id === staleRequestId ? 5 : 0,
        reservationId: null,
        retryAt,
        expiresAt: id === expiredId ? retryAt : expiresAt,
        updatedAt: retryAt,
      })),
    })
    await prisma.gitHubWebhookDelivery.createMany({
      data: receivedIds.map((id) => ({
        id,
        event: "repository",
        payloadDigest: "a".repeat(64),
      })),
    })
    const readActive = vi.spyOn(prisma.gitHubWebhookRedelivery, "findMany")
    const readReceipts = vi.spyOn(prisma.gitHubWebhookDelivery, "findMany")
    const update = vi.spyOn(prisma.gitHubWebhookRedelivery, "updateMany")

    await settleGitHubWebhookRedeliveries(prisma, {
      deliveredIds,
      keepLease: () => Promise.resolve(true),
      maximumAttempts: 5,
      now,
      staleBefore: now,
    })

    expect(await prisma.gitHubWebhookRedelivery.count({ where: { state: "succeeded" } })).toBe(
      receivedIds.length + deliveredIds.length,
    )
    await expect(
      prisma.gitHubWebhookRedelivery.findUniqueOrThrow({ where: { id: pendingId } }),
    ).resolves.toMatchObject({ state: "pending", attempts: 0 })
    for (const [id, failureCode] of [
      [expiredId, "window_expired"],
      [exhaustedId, "attempts_exhausted"],
      [staleRequestId, "attempts_exhausted"],
    ]) {
      await expect(
        prisma.gitHubWebhookRedelivery.findUniqueOrThrow({ where: { id } }),
      ).resolves.toMatchObject({ state: "failed", failureCode, attempts: id === expiredId ? 0 : 5 })
    }
    expect(readActive.mock.calls.length).toBeGreaterThan(1)
    for (const [query] of readActive.mock.calls) {
      expect(query?.take).toBeGreaterThan(0)
      expect(query?.take).toBeLessThanOrEqual(500)
    }
    for (const [query] of readReceipts.mock.calls) {
      expect(query?.where?.id).toEqual({ in: expect.any(Array) as string[] })
      expect((query?.where?.id as { in: string[] }).in.length).toBeLessThanOrEqual(500)
    }
    for (const [query] of update.mock.calls) {
      if (query?.where?.id) {
        expect((query.where.id as { in: string[] }).in.length).toBeLessThanOrEqual(500)
      }
    }
  })

  it("leaves incomplete receipts eligible for retry while settling completed receipts", async () => {
    const now = new Date("2026-01-02T00:00:00Z")
    const incompleteId = randomUUID()
    const completeId = randomUUID()
    await prisma.gitHubWebhookRedelivery.createMany({
      data: [incompleteId, completeId].map((id, index) => ({
        id,
        githubDeliveryId: BigInt(index + 1),
        event: "repository",
        state: "waiting",
        attempts: 1,
        retryAt: now,
        expiresAt: new Date("2026-01-03T00:00:00Z"),
      })),
    })
    await prisma.gitHubWebhookDelivery.createMany({
      data: [
        {
          id: incompleteId,
          event: "repository",
          payloadDigest: "a".repeat(64),
          processingComplete: false,
        },
        {
          id: completeId,
          event: "repository",
          payloadDigest: "b".repeat(64),
          processingComplete: true,
        },
      ],
    })

    await settleGitHubWebhookRedeliveries(prisma, {
      deliveredIds: [],
      keepLease: () => Promise.resolve(true),
      maximumAttempts: 5,
      now,
      staleBefore: now,
    })

    await expect(
      prisma.gitHubWebhookRedelivery.findUniqueOrThrow({ where: { id: incompleteId } }),
    ).resolves.toMatchObject({ state: "waiting", attempts: 1 })
    await expect(
      prisma.gitHubWebhookRedelivery.findUniqueOrThrow({ where: { id: completeId } }),
    ).resolves.toMatchObject({ state: "succeeded", attempts: 1 })
  })
})
