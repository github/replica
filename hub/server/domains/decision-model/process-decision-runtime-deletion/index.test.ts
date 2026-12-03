import { describe, expect, it, vi } from "vitest"

import type { DecisionModelDependencies } from "../types.ts"
import { processDecisionRuntimeDeletion } from "./index.ts"

describe("processDecisionRuntimeDeletion()", () => {
  it("persists disclosed copy references and the durable pending receipt", async () => {
    const saveRuntimeCopies = vi.fn()
    const updateDeletionReceipt = vi.fn()
    const requireRepositoryAdministrator = vi.fn()
    const dependencies = {
      authorization: { requireRepositoryAdministrator },
      runtime: {
        listRuntimeCopies: vi.fn().mockResolvedValue({
          items: [
            {
              id: "copy-1",
              runtimeCopyId: "copy-1",
              kind: "taskset",
              sourceTrainingExportId: "export-1",
              permittingGrantIds: ["grant-1"],
              tasksetDigest: `sha256:${"a".repeat(64)}`,
              useState: "active",
              storage: { connector: "local", reference: "taskset:1" },
              retention: {},
            },
          ],
          nextCursor: null,
        }),
        requestDeletion: vi.fn().mockResolvedValue({
          id: "deletion-1",
          state: "pending",
          selectors: { grantId: "grant-1" },
          items: [],
          pendingItems: [
            {
              kind: "candidate",
              runtimeCopyId: "candidate-1",
              code: "delete_unavailable",
              retryable: true,
            },
          ],
          failures: [],
          revokedAt: "2026-11-19T18:00:00.000Z",
          updatedAt: "2026-11-19T18:00:00.000Z",
        }),
        getDeletion: vi.fn(),
      },
      store: {
        createOrGetDeletion: vi.fn().mockResolvedValue({
          id: "11111111-1111-4111-8111-111111111111",
          runtimeDeletionId: null,
          state: "PENDING",
        }),
        saveRuntimeCopies,
        updateDeletionReceipt,
      },
    } as unknown as DecisionModelDependencies

    await expect(
      processDecisionRuntimeDeletion(
        {
          repositoryId: "22222222-2222-4222-8222-222222222222",
          actorMembershipId: "33333333-3333-4333-8333-333333333333",
          actorLogin: "mona",
          selectors: { grantId: "grant-1" },
          reason: "training consent withdrawn",
          idempotencyKey: "delete-grant-1",
        },
        dependencies,
      ),
    ).resolves.toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      state: "pending",
      pending: 1,
      failures: 0,
      completedAt: null,
    })
    expect(saveRuntimeCopies).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222", [
      expect.objectContaining({ runtimeCopyId: "copy-1" }),
    ])
    expect(updateDeletionReceipt).toHaveBeenCalledWith(
      "11111111-1111-4111-8111-111111111111",
      expect.objectContaining({ id: "deletion-1", state: "pending" }),
    )
    expect(requireRepositoryAdministrator).toHaveBeenCalledWith({
      membershipId: "33333333-3333-4333-8333-333333333333",
      repositoryId: "22222222-2222-4222-8222-222222222222",
    })
  })

  it("allows a recorded training withdrawal without current repository access", async () => {
    const selectors = { grantId: "withdrawn-training-grant" }
    const requireRepositoryAdministrator = vi.fn()
    const createOrGetDeletion = vi.fn().mockResolvedValue({
      id: "deletion-1",
      runtimeDeletionId: null,
      state: "PENDING",
    })
    const requestDeletion = vi.fn().mockResolvedValue({
      id: "runtime-deletion-1",
      state: "complete",
      selectors,
      items: [],
      pendingItems: [],
      failures: [],
      revokedAt: "2026-11-19T18:00:00.000Z",
      updatedAt: "2026-11-19T18:00:00.000Z",
      completedAt: "2026-11-19T18:00:00.000Z",
    })
    const dependencies = {
      authorization: { requireRepositoryAdministrator },
      runtime: {
        listRuntimeCopies: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
        requestDeletion,
        getDeletion: vi.fn(),
      },
      store: {
        createOrGetDeletion,
        saveRuntimeCopies: vi.fn(),
        updateDeletionReceipt: vi.fn(),
      },
    } as unknown as DecisionModelDependencies

    await expect(
      processDecisionRuntimeDeletion(
        {
          repositoryId: "22222222-2222-4222-8222-222222222222",
          actorMembershipId: "33333333-3333-4333-8333-333333333333",
          actorLogin: "former-member",
          selectors,
          reason: "training consent withdrawn",
          idempotencyKey: "withdrawal:withdrawal-1:grant",
        },
        dependencies,
        "recorded_training_withdrawal",
      ),
    ).resolves.toMatchObject({ state: "complete", pending: 0 })

    expect(requireRepositoryAdministrator).not.toHaveBeenCalled()
    expect(createOrGetDeletion).toHaveBeenCalledWith(expect.objectContaining({ selectors }))
    expect(requestDeletion).toHaveBeenCalledWith(expect.objectContaining({ selectors }))
  })

  it("leaves the runtime untouched while a Build evaluation defers cleanup", async () => {
    const listRuntimeCopies = vi.fn()
    const requestDeletion = vi.fn()
    const dependencies = {
      authorization: { requireRepositoryAdministrator: vi.fn() },
      store: {
        createOrGetDeletion: vi.fn().mockResolvedValue({
          id: "deletion-1",
          runtimeDeletionId: null,
          state: "PENDING",
          cleanupDeferred: true,
        }),
      },
      runtime: { listRuntimeCopies, requestDeletion },
    } as unknown as DecisionModelDependencies

    await expect(
      processDecisionRuntimeDeletion(
        {
          repositoryId: "22222222-2222-4222-8222-222222222222",
          actorMembershipId: null,
          actorLogin: "system",
          selectors: { grantId: "withdrawn-grant" },
          reason: "Training consent was withdrawn.",
          idempotencyKey: "withdrawal-busy",
        },
        dependencies,
        "recorded_training_withdrawal",
      ),
    ).rejects.toMatchObject({ code: "control_busy" })
    expect(listRuntimeCopies).not.toHaveBeenCalled()
    expect(requestDeletion).not.toHaveBeenCalled()
  })

  it("does not record an ordinary deletion when repository-admin authorization fails", async () => {
    const requireRepositoryAdministrator = vi
      .fn()
      .mockRejectedValue(new Error("repository administrator required"))
    const createOrGetDeletion = vi.fn()
    const dependencies = {
      authorization: { requireRepositoryAdministrator },
      store: { createOrGetDeletion },
    } as unknown as DecisionModelDependencies

    await expect(
      processDecisionRuntimeDeletion(
        {
          repositoryId: "22222222-2222-4222-8222-222222222222",
          actorMembershipId: "33333333-3333-4333-8333-333333333333",
          actorLogin: "mona",
          selectors: { grantId: "ordinary-grant" },
          reason: "requested deletion",
          idempotencyKey: "ordinary-delete",
        },
        dependencies,
      ),
    ).rejects.toThrow("repository administrator required")

    expect(requireRepositoryAdministrator).toHaveBeenCalledOnce()
    expect(createOrGetDeletion).not.toHaveBeenCalled()
  })
})
