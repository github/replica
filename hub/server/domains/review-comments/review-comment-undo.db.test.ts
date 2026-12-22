import { describe, expect, it } from "vitest"

import { prisma } from "../../integrations/prisma"
import { listDeletedReviewComments } from "../../repositories/review-comments/list-deleted-review-comments"
import { listRepositoryReviewThreads } from "../../repositories/review-comments/list-repository-review-threads"
import { markReviewCommentLearningRedacted } from "../../repositories/review-comments/mark-review-comment-learning-redacted"
import { purgeExpiredReviewComments } from "../../repositories/review-comments/purge-expired-review-comments"

import { captureRepositoryReviewSnapshot } from "./capture-repository-review-snapshot"
import { createReviewCommentService } from "./create-review-comment-service"

const sessionDigest = "a".repeat(64)
const day = 24 * 60 * 60 * 1_000

const anchor = {
  schemaVersion: 1 as const,
  kind: "element" as const,
  route: { pathname: "/", search: "", hash: "" },
  selector: "#card",
  accessibleName: "Card ending 4242",
  tagName: "section",
  selectedText: "4242",
  rect: { x: 0, y: 0, width: 100, height: 40 },
  viewport: { width: 1280, height: 800, scrollX: 0, scrollY: 0 },
  elementOffset: { x: 0.5, y: 0.5 },
}

async function createUser(login: string) {
  const user = await prisma.user.create({
    data: { profile: { create: { provider: "github", login, name: null } } },
  })
  return { userId: user.id, login, name: null }
}

async function setup() {
  const repository = await prisma.repository.create({
    data: { nameWithOwner: "team/undo", defaultBranch: "main" },
  })
  const prototype = await prisma.prototype.create({
    data: {
      repositoryId: repository.id,
      branchName: "prototype/checkout",
      name: "Checkout",
      registeredAt: new Date("2026-11-01T00:00:00Z"),
    },
  })
  const build = await prisma.build.create({
    data: { prototypeId: prototype.id, number: 1, state: "successful" },
  })
  const author = await createUser("octocat")
  const reader = await createUser("mona")
  const service = createReviewCommentService(prisma, () => Promise.resolve(true))
  const scope = { sessionDigest, repositoryId: repository.id, prototypeId: prototype.id }
  const thread = await service.createThread({
    ...scope,
    buildNumber: build.number,
    body: "Private root text",
    anchor,
    actor: author,
  })
  const withReply = await service.createReply({
    ...scope,
    threadId: thread.id,
    body: "Reader reply text",
    actor: reader,
  })
  const reply = withReply.replies[0]
  if (!reply) throw new Error("Expected a reply")
  return { repository, prototype, author, reader, service, scope, thread, reply }
}

function expire(publicId: number) {
  return prisma.reviewComment.update({
    where: { publicId },
    data: { undoExpiresAt: new Date(Date.now() - 1_000) },
  })
}

describe("review comment Undo", () => {
  it("hides a deleted thread from everyone but its author and restores it with replies", async () => {
    const { repository, prototype, author, reader, service, scope, thread, reply } = await setup()

    const before = Date.now()
    const deleted = await service.deleteComment({
      ...scope,
      commentId: thread.root.id,
      actor: author,
    })
    expect(deleted.root.body).toBe("Private root text")
    expect(deleted.replies.map(({ body }) => body)).toEqual(["Reader reply text"])
    expect(deleted.root.undoExpiresAt!.getTime()).toBeGreaterThanOrEqual(before + day - 1_000)

    await expect(
      service.listPrototypeThreads(repository.id, prototype.id, reader.userId),
    ).resolves.toEqual([])
    const [own] = await service.listPrototypeThreads(repository.id, prototype.id, author.userId)
    expect(own).toMatchObject({
      root: { body: "Private root text" },
      replies: [{ body: "Reader reply text", undoExpiresAt: null }],
    })
    expect(own?.anchor).toMatchObject({ accessibleName: "", selectedText: "" })
    await expect(
      listRepositoryReviewThreads(prisma, repository, reader.userId),
    ).resolves.toHaveLength(0)
    await expect(
      service.createReply({ ...scope, threadId: thread.id, body: "Late", actor: reader }),
    ).rejects.toMatchObject({ code: "not_found" })
    await expect(
      service.restoreComment({ ...scope, commentId: thread.root.id, actor: reader }),
    ).rejects.toMatchObject({ code: "not_found" })

    const snapshot = await captureRepositoryReviewSnapshot(prisma, repository.id)
    expect(snapshot.threads[0]?.root.body).toBeNull()
    expect(snapshot.threads[0]?.replies[0]?.body).toBeNull()
    const redaction = await listDeletedReviewComments(prisma)
    expect(redaction.map(({ publicId }) => publicId).sort()).toEqual(
      [thread.root.id, reply.id].sort(),
    )

    const restored = await service.restoreComment({
      ...scope,
      commentId: thread.root.id,
      actor: author,
    })
    expect(restored.root).toMatchObject({
      body: "Private root text",
      deletedAt: null,
      undoExpiresAt: null,
    })
    expect(restored.replies.map(({ body }) => body)).toEqual(["Reader reply text"])
    await expect(
      service.listPrototypeThreads(repository.id, prototype.id, reader.userId),
    ).resolves.toHaveLength(1)
  })

  it("keeps a deleted thread's anchor text out of learning snapshots even after Undo", async () => {
    const { repository, author, service, scope, thread } = await setup()

    await service.deleteComment({ ...scope, commentId: thread.root.id, actor: author })
    const whileDeleted = await captureRepositoryReviewSnapshot(prisma, repository.id)

    await expect(
      markReviewCommentLearningRedacted(prisma, {
        repositoryId: repository.id,
        commentId: thread.root.id,
        redactedAt: new Date(),
      }),
    ).resolves.toEqual({ count: 1 })
    const restored = await service.restoreComment({
      ...scope,
      commentId: thread.root.id,
      actor: author,
    })
    expect(restored.anchor).toMatchObject({
      accessibleName: anchor.accessibleName,
      selectedText: anchor.selectedText,
    })
    const afterUndo = await captureRepositoryReviewSnapshot(prisma, repository.id)

    const redacted = {
      id: thread.id,
      anchor: { accessibleName: "", selectedText: "" },
      root: { body: null },
      replies: [{ body: null }],
    }
    expect([whileDeleted.threads[0], afterUndo.threads[0]]).toMatchObject([redacted, redacted])
  })

  it("keeps a deleted reply as a placeholder that only its author can restore", async () => {
    const { repository, prototype, author, reader, service, scope, reply } = await setup()

    await service.deleteComment({ ...scope, commentId: reply.id, actor: reader })

    const [forAuthor] = await service.listPrototypeThreads(
      repository.id,
      prototype.id,
      author.userId,
    )
    expect(forAuthor?.replies[0]).toMatchObject({
      body: null,
      undoExpiresAt: null,
      author: { login: "mona" },
    })
    const [forReader] = await service.listPrototypeThreads(
      repository.id,
      prototype.id,
      reader.userId,
    )
    expect(forReader?.replies[0]).toMatchObject({ body: "Reader reply text" })
    expect(forReader?.replies[0]?.undoExpiresAt).toBeInstanceOf(Date)
    await expect(
      service.restoreComment({ ...scope, commentId: reply.id, actor: author }),
    ).rejects.toMatchObject({ code: "forbidden" })

    const restored = await service.restoreComment({
      ...scope,
      commentId: reply.id,
      actor: reader,
    })
    expect(restored.replies[0]?.body).toBe("Reader reply text")
  })

  it("keeps already deleted replies deleted and blocks restoring them inside a deleted thread", async () => {
    const { author, reader, service, scope, thread, reply } = await setup()

    await service.deleteComment({ ...scope, commentId: reply.id, actor: reader })
    await service.deleteComment({ ...scope, commentId: thread.root.id, actor: author })
    await expect(
      service.restoreComment({ ...scope, commentId: reply.id, actor: reader }),
    ).rejects.toMatchObject({ code: "not_found" })

    const restored = await service.restoreComment({
      ...scope,
      commentId: thread.root.id,
      actor: author,
    })
    expect(restored.replies[0]).toMatchObject({ body: null })
  })

  it("rejects Undo after the deadline and for deletions made before Undo existed", async () => {
    const { repository, prototype, author, reader, service, scope, thread, reply } = await setup()

    await service.deleteComment({ ...scope, commentId: thread.root.id, actor: author })
    await expire(thread.root.id)
    await expect(
      service.restoreComment({ ...scope, commentId: thread.root.id, actor: author }),
    ).rejects.toMatchObject({ code: "unprocessable" })
    await expect(
      service.listPrototypeThreads(repository.id, prototype.id, author.userId),
    ).resolves.toEqual([])

    await prisma.reviewComment.update({
      where: { publicId: reply.id },
      data: { deletedAt: new Date(), undoExpiresAt: null },
    })
    await prisma.reviewComment.update({
      where: { publicId: thread.root.id },
      data: { undoExpiresAt: null },
    })
    await expect(
      service.restoreComment({ ...scope, commentId: reply.id, actor: reader }),
    ).rejects.toMatchObject({ code: "unprocessable" })
  })

  it("erases text, mentions, and reactions once Undo ends but leaves restored comments", async () => {
    const { author, reader, service, scope, thread, reply } = await setup()
    const stored = await prisma.reviewComment.findUniqueOrThrow({
      where: { publicId: reply.id },
    })
    await prisma.reviewMention.create({
      data: { commentId: stored.id, recipientKey: "github:1", login: "octocat" },
    })
    await prisma.reviewReaction.create({
      data: { commentId: stored.id, userId: author.userId, content: "heart" },
    })

    await service.deleteComment({ ...scope, commentId: reply.id, actor: reader })
    await service.deleteComment({ ...scope, commentId: thread.root.id, actor: author })
    await service.restoreComment({ ...scope, commentId: thread.root.id, actor: author })
    await expire(reply.id)

    await expect(purgeExpiredReviewComments(prisma, new Date())).resolves.toBe(1)
    await expect(
      prisma.reviewComment.findMany({
        where: { threadId: stored.threadId },
        orderBy: { createdAt: "asc" },
        select: { body: true, _count: { select: { mentions: true, reactions: true } } },
      }),
    ).resolves.toEqual([
      { body: "Private root text", _count: { mentions: 0, reactions: 0 } },
      { body: "", _count: { mentions: 0, reactions: 0 } },
    ])
    await expect(purgeExpiredReviewComments(prisma, new Date())).resolves.toBe(0)
  })

  it("erases a deleted thread's replies and anchor text once Undo ends", async () => {
    const { author, service, scope, thread } = await setup()

    await service.deleteComment({ ...scope, commentId: thread.root.id, actor: author })
    await expire(thread.root.id)
    await purgeExpiredReviewComments(prisma, new Date())

    const root = await prisma.reviewComment.findUniqueOrThrow({
      where: { publicId: thread.root.id },
      select: { threadId: true },
    })
    const stored = await prisma.reviewThread.findUniqueOrThrow({
      where: { id: root.threadId },
      select: { anchor: true, comments: { select: { body: true, deletedAt: true } } },
    })
    expect(stored.comments.map(({ body }) => body)).toEqual(["", ""])
    expect(stored.comments.every(({ deletedAt }) => deletedAt instanceof Date)).toBe(true)
    expect(stored.anchor).toMatchObject({ accessibleName: "", selectedText: "" })
  })
})
