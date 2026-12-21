import { describe, expect, it, vi } from "vitest"

import type { PrismaClient } from "../../../generated/prisma/client.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors"

import { createReviewCommentService } from "."

describe("createReviewCommentService()", () => {
  it("does not mutate review comments when authorization was omitted at runtime", async () => {
    const findRepository = vi.fn()
    const database = {
      $transaction: vi.fn(async (operation: (client: never) => Promise<unknown>) =>
        operation({ repository: { findFirst: findRepository } } as never),
      ),
    } as unknown as Pick<PrismaClient, "$transaction" | "repository">

    await expect(async () => {
      // JavaScript callers can omit a required TypeScript argument.
      // @ts-expect-error Authorization is required for review mutations.
      const service = createReviewCommentService(database)
      await service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: { userId: "1d92c847-f217-4c48-9824-e25d4a36f821", login: "mona", name: null },
      })
    }).rejects.toBeInstanceOf(Error)
    expect(findRepository).not.toHaveBeenCalled()
  })

  it("rejects a mutation when transaction-bound session authority is gone", async () => {
    const transaction = vi.fn(async (operation: (client: never) => Promise<unknown>) =>
      operation({} as never),
    )
    const service = createReviewCommentService(
      { $transaction: transaction } as unknown as Pick<PrismaClient, "$transaction" | "repository">,
      () => Promise.resolve(false),
    )

    await expect(
      service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: {
          userId: "1d92c847-f217-4c48-9824-e25d4a36f821",
          login: "mona",
          name: "Mona",
        },
      }),
    ).rejects.toMatchObject({
      code: "unauthorized",
      message: "Sign in to continue.",
    })
  })

  it("returns a conflict after bounded transaction retries are exhausted", async () => {
    const transaction = vi.fn().mockRejectedValue({ originalCode: "40001" })
    const service = createReviewCommentService(
      { $transaction: transaction } as unknown as Pick<PrismaClient, "$transaction" | "repository">,
      () => Promise.resolve(true),
    )

    await expect(
      service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: {
          userId: "1d92c847-f217-4c48-9824-e25d4a36f821",
          login: "mona",
          name: "Mona",
        },
      }),
    ).rejects.toMatchObject({
      code: "conflict",
      message: "The review thread changed. Try again.",
    })
    expect(transaction).toHaveBeenCalledTimes(3)
  })

  it("maps a typed learning lock failure to a conflict without relying on its message", async () => {
    const busy = new LearningExecutionBusyError()
    busy.message = "The learning lock is held."
    const transaction = vi.fn()
    const service = createReviewCommentService(
      { $transaction: transaction } as unknown as Pick<PrismaClient, "$transaction" | "repository">,
      () => Promise.resolve(true),
      { withDeleteLock: () => Promise.reject(busy) },
    )

    await expect(
      service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: { userId: "1d92c847-f217-4c48-9824-e25d4a36f821", login: "mona", name: null },
      }),
    ).rejects.toMatchObject({ code: "conflict" })
    expect(transaction).not.toHaveBeenCalled()
  })

  it("preserves unrelated lock failures even when their message resembles a busy lock", async () => {
    const failure = new Error("Another learning operation is still running.")
    const service = createReviewCommentService(
      {} as Pick<PrismaClient, "$transaction" | "repository">,
      () => Promise.resolve(true),
      { withDeleteLock: () => Promise.reject(failure) },
    )

    await expect(
      service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: { userId: "1d92c847-f217-4c48-9824-e25d4a36f821", login: "mona", name: null },
      }),
    ).rejects.toBe(failure)
  })

  it("returns a committed deletion and logs a failing learning cleanup", async () => {
    const now = new Date("2026-01-05T00:00:00.000Z")
    const transaction = vi.fn().mockResolvedValue({
      ok: true,
      value: {
        redact: [1],
        thread: {
          id: "thread-1",
          repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
          prototype: { id: "prototype-1", name: "Checkout", branchName: "checkout" },
          build: { number: 1 },
          anchor: {
            schemaVersion: 1,
            kind: "element",
            route: { pathname: "/", search: "", hash: "" },
            selector: "#email",
            accessibleName: "Email",
            tagName: "input",
            selectedText: "",
            rect: { x: 0, y: 0, width: 100, height: 40 },
            viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
            elementOffset: { x: 0.5, y: 0.5 },
          },
          activityVersion: 2,
          collaborationVersion: 2,
          comments: [
            {
              id: "comment-1",
              publicId: 1,
              rootId: null,
              body: null,
              authorId: "1d92c847-f217-4c48-9824-e25d4a36f821",
              authorLogin: "mona",
              authorName: null,
              createdAt: now,
              updatedAt: now,
              editedAt: null,
              deletedAt: now,
            },
          ],
          resolutionEvents: [],
          reads: [],
          resolvedAt: null,
          createdAt: now,
          updatedAt: now,
        },
      },
    })
    const failure = new Error("Learning cleanup failed after commit")
    const onDeleted = vi.fn().mockRejectedValue(failure)
    const logger = { error: vi.fn() }
    const service = createReviewCommentService(
      { $transaction: transaction } as unknown as Pick<PrismaClient, "$transaction" | "repository">,
      () => Promise.resolve(true),
      { redaction: { onDeleted, logger } },
    )

    await expect(
      service.deleteComment({
        sessionDigest: "a".repeat(64),
        repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
        prototypeId: "ddcbd25d-72b4-45be-9324-677b4ca04dac",
        commentId: 1,
        actor: { userId: "1d92c847-f217-4c48-9824-e25d4a36f821", login: "mona", name: null },
      }),
    ).resolves.toMatchObject({ root: { id: 1, body: null, deletedAt: now } })
    expect(transaction).toHaveBeenCalledOnce()
    expect(onDeleted).toHaveBeenCalledWith({
      repositoryId: "4bb7f30d-d68e-45c7-b15f-a5e1bcd6ac43",
      commentId: 1,
      actorLogin: "mona",
    })
    expect(logger.error).toHaveBeenCalledOnce()
  })
})
