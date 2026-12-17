import { describe, expect, it } from "vitest"
import { z } from "zod"

import { createDecisionModelStore } from "../../domains/decision-model/create-decision-model-store"
import { prisma } from "../../integrations/prisma"

describe("decision runtime deletions", () => {
  it("does not save a browser deletion after session authority is lost", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/ended-session", defaultBranch: "main" },
    })
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(false),
    })
    await expect(
      store.createOrGetDeletion!({
        repositoryId: repository.id,
        requestedByMembershipId: membership.id,
        idempotencyKey: "denied-browser",
        selectors: { grantId: "grant-1" },
        reason: "Training consent was withdrawn.",
      }),
    ).rejects.toMatchObject({ code: "access_denied" })
    expect(await prisma.decisionRuntimeDeletion.count()).toBe(0)
  })

  it("records a system withdrawal without attributing it to a repository member", async () => {
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/withdrawn-member", defaultBranch: "main" },
    })
    const store = createDecisionModelStore(prisma)
    const deletion = await store.createOrGetDeletion!({
      repositoryId: repository.id,
      requestedByMembershipId: null,
      idempotencyKey: "withdrawal:former-member:grant",
      selectors: { grantId: "grant-1" },
      reason: "Training consent was withdrawn.",
    })
    await expect(
      prisma.decisionRuntimeDeletion.findUniqueOrThrow({
        where: { id: deletion.id },
      }),
    ).resolves.toMatchObject({ requestedByMembershipId: null, grantId: "grant-1" })
    await store.updateDeletionReceipt!(deletion.id, {
      id: "system-deletion-1",
      state: "completed",
      selectors: { grantId: "grant-1" },
      items: [],
      pendingItems: [],
      failures: [],
      revokedAt: "2026-11-19T18:00:00.000Z",
      updatedAt: "2026-11-19T18:01:00.000Z",
      completedAt: "2026-11-19T18:01:00.000Z",
    })
    await expect(
      prisma.securityAudit.findFirstOrThrow({
        where: { action: "decision.runtime_deletion.completed" },
      }),
    ).resolves.toMatchObject({ context: { actorMembershipId: null, repositoryId: repository.id } })
  })
  it("persists safe copy references and reconciles a receipt across store recreation", async () => {
    const user = await prisma.user.create({ data: {} })
    const membership = await prisma.membership.create({ data: { userId: user.id } })
    const repository = await prisma.repository.create({
      data: { nameWithOwner: "team/privacy", defaultBranch: "main" },
    })
    const store = createDecisionModelStore(prisma, {
      authorizeRepositoryAdministration: () => Promise.resolve(true),
    })
    const deletion = await store.createOrGetDeletion!({
      repositoryId: repository.id,
      requestedByMembershipId: membership.id,
      idempotencyKey: "withdraw-grant-1",
      selectors: { grantId: "grant-1" },
      reason: "training consent withdrawn",
    })
    await store.saveRuntimeCopies!(repository.id, [
      {
        id: "copy-1",
        runtimeCopyId: "copy-1",
        kind: "candidate",
        sourceTrainingExportId: "export-1",
        permittingGrantIds: ["grant-1"],
        evidenceDigest: `sha256:${"a".repeat(64)}`,
        tasksetDigest: `sha256:${"b".repeat(64)}`,
        useState: "revoked",
        promotionState: "ineligible",
        storage: { connector: "local", reference: "candidate:1" },
        retention: { mode: "delete_on_withdrawal" },
        createdAt: "2026-11-19T18:00:00.000Z",
      },
    ])
    await expect(
      prisma.decisionRuntimeCopy.findUniqueOrThrow({
        where: {
          repositoryId_runtimeCopyId: {
            repositoryId: repository.id,
            runtimeCopyId: "copy-1",
          },
        },
        select: {
          runtimeConnector: true,
          runtimeReference: true,
          grantIds: true,
        },
      }),
    ).resolves.toEqual({
      runtimeConnector: "local",
      runtimeReference: "candidate:1",
      grantIds: ["grant-1"],
    })
    await store.updateDeletionReceipt!(deletion.id, {
      id: "deletion-1",
      state: "pending",
      selectors: { grantId: "grant-1" },
      items: [],
      pendingItems: [
        {
          kind: "candidate",
          runtimeCopyId: "copy-1",
          code: "delete_unavailable",
          retryable: true,
        },
      ],
      failures: [],
      revokedAt: "2026-11-19T18:00:00.000Z",
      updatedAt: "2026-11-19T18:00:00.000Z",
    })

    const reopened = createDecisionModelStore(prisma)
    expect(await reopened.listPendingDeletions!()).toEqual([
      expect.objectContaining({ id: deletion.id, runtimeDeletionId: "deletion-1" }),
    ])
    await reopened.updateDeletionReceipt!(deletion.id, {
      id: "deletion-1",
      state: "completed",
      selectors: { grantId: "grant-1" },
      items: [
        {
          kind: "candidate",
          runtimeCopyId: "copy-1",
          state: "deleted",
          storage: { connector: "local", reference: "candidate:1" },
          retention: { mode: "delete_on_withdrawal" },
        },
      ],
      pendingItems: [],
      failures: [],
      revokedAt: "2026-11-19T18:00:00.000Z",
      completedAt: "2026-11-19T18:01:00.000Z",
      updatedAt: "2026-11-19T18:01:00.000Z",
    })

    expect(await reopened.listPendingDeletions!()).toEqual([])
    const savedReceipt = z
      .object({
        items: z.array(
          z
            .object({
              storage: z.object({ connector: z.string(), reference: z.string() }),
              retention: z.object({ mode: z.string() }),
            })
            .loose(),
        ),
      })
      .loose()
      .parse(
        (
          await prisma.decisionRuntimeDeletion.findUniqueOrThrow({
            where: { id: deletion.id },
            select: { receipt: true },
          })
        ).receipt,
      )
    expect(savedReceipt.items[0]).toMatchObject({
      storage: { connector: "local", reference: "candidate:1" },
      retention: { mode: "delete_on_withdrawal" },
    })
    expect(
      await prisma.securityAudit.count({
        where: { action: "decision.runtime_deletion.completed" },
      }),
    ).toBe(1)
  })
})
