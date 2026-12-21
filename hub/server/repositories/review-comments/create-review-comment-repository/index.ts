import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"
import {
  collaborationInclude,
  eligibleReviewPrototype,
  markReviewThreadRead,
} from "../collaboration-queries/index.ts"
import type { CollaborationThread } from "../collaboration-queries/index.ts"
import { viewableReviewThread } from "../review-thread-visibility/index.ts"
import type { ReviewPersistenceFailure, ReviewPersistenceResult } from "../types.ts"
import {
  maximumPrototypeReviewActivity,
  maximumPrototypeReviewComments,
  reviewUndoWindowMs,
} from "../constants.ts"

type Database = Pick<PrismaClient, "$transaction" | "repository">
type Transaction = Prisma.TransactionClient
type Repository = { id: string; defaultBranch: string }

export interface ReviewActivity {
  threadId: string
  commentId: string
  sourceId: string
  kind:
    "comment" | "reply" | "edited" | "deleted" | "restored" | "resolved" | "reopened" | "reaction"
  content?: string
}

interface Mutation {
  repositoryId: string
  prototypeId: string
  actor: { userId: string; login: string; name: string | null }
  authorize: (transaction: Transaction) => Promise<boolean>
  record: (transaction: Transaction, activity: ReviewActivity) => Promise<void>
}

type Change = { id: string; version: number | null; redact?: number[] }
type Result<T> = ReviewPersistenceResult<T>

function failure(reason: ReviewPersistenceFailure) {
  return { ok: false as const, reason }
}

function success<T>(value: T) {
  return { ok: true as const, value }
}

function scope(input: Mutation, repository: Repository): Prisma.ReviewThreadWhereInput {
  return {
    repositoryId: repository.id,
    prototypeId: input.prototypeId,
    repository: { removedAt: null },
    prototype: eligibleReviewPrototype(repository, input.prototypeId),
  }
}

function authorFields(actor: Mutation["actor"]) {
  return { authorId: actor.userId, authorLogin: actor.login, authorName: actor.name }
}

function findRoot(
  transaction: Transaction,
  input: Mutation & { threadId: number },
  repository: Repository,
) {
  return transaction.reviewComment.findFirst({
    where: { rootId: null, publicId: input.threadId, thread: scope(input, repository) },
    include: { thread: true },
  })
}

function findMessage(
  transaction: Transaction,
  input: Mutation & { commentId: number },
  repository: Repository,
) {
  return transaction.reviewComment.findFirst({
    where: { publicId: input.commentId, thread: scope(input, repository) },
    include: { thread: true, root: true },
  })
}

type StoredRoot = { authorId: string; deletedAt: Date | null; undoExpiresAt: Date | null }

/**
 * An undoable root deletion hides the whole thread. Its author learns that the thread is
 * deleted; everyone else finds nothing.
 */
function hiddenThreadFailure(
  root: StoredRoot,
  actor: Mutation["actor"],
  missing: "comment_not_found" | "thread_not_found",
) {
  if (!root.deletedAt || !root.undoExpiresAt) return null
  return root.authorId === actor.userId ? ("thread_deleted" as const) : missing
}

async function advanceThread(
  transaction: Transaction,
  thread: { id: string; collaborationVersion: number },
  data: Prisma.ReviewThreadUncheckedUpdateManyInput = {},
) {
  const updated = await transaction.reviewThread.updateMany({
    where: { id: thread.id, collaborationVersion: thread.collaborationVersion },
    data: {
      activityVersion: { increment: 1 },
      ...data,
      collaborationVersion: { increment: 1 },
    },
  })
  return updated.count === 1
}

function countPrototypeComments(
  transaction: Transaction,
  repositoryId: string,
  prototypeId: string,
) {
  return transaction.reviewComment.count({ where: { thread: { repositoryId, prototypeId } } })
}

async function countPrototypeActivity(
  transaction: Transaction,
  repositoryId: string,
  prototypeId: string,
) {
  const where = { thread: { repositoryId, prototypeId } }
  const resolutions = await transaction.reviewThreadResolutionEvent.count({ where })
  const reactions = await transaction.reviewReaction.count({ where: { comment: where } })
  return resolutions + reactions
}

async function lockPrototype(transaction: Transaction, prototypeId: string) {
  // The row lock queues additions per prototype; serializable retries recount after a stale snapshot.
  // NO KEY UPDATE still lets Build and share-link inserts check their prototype foreign key.
  await transaction.$queryRaw`
    SELECT "id" FROM "prototypes" WHERE "id" = ${prototypeId}::uuid FOR NO KEY UPDATE
  `
}

async function lockPrototypeForMutation(transaction: Transaction, input: Mutation) {
  await lockPrototype(transaction, input.prototypeId)
  // The session can expire while this lock waits, so authority is read again before writing.
  return input.authorize(transaction)
}

async function checkCommentCapacity(
  transaction: Transaction,
  input: Mutation,
  repository: Repository,
) {
  if (!(await lockPrototypeForMutation(transaction, input))) return "session_invalid" as const
  const count = await countPrototypeComments(transaction, repository.id, input.prototypeId)
  return count < maximumPrototypeReviewComments ? null : ("collection_full" as const)
}

async function checkActivityCapacity(
  transaction: Transaction,
  input: Mutation,
  repository: Repository,
) {
  if (!(await lockPrototypeForMutation(transaction, input))) return "session_invalid" as const
  const count = await countPrototypeActivity(transaction, repository.id, input.prototypeId)
  return count < maximumPrototypeReviewActivity ? null : ("activity_full" as const)
}

export function createReviewCommentRepository(database: Database) {
  function mutate(
    input: Mutation,
    change: (transaction: Transaction, repository: Repository) => Promise<Result<Change>>,
  ): Promise<Result<CollaborationThread>> {
    return mutateWith(input, change, (thread) => thread)
  }

  function mutateWith<Value>(
    input: Mutation,
    change: (transaction: Transaction, repository: Repository) => Promise<Result<Change>>,
    finish: (thread: CollaborationThread, change: Change) => Value,
  ): Promise<Result<Value>> {
    return database.$transaction(
      async (transaction) => {
        if (!(await input.authorize(transaction))) return failure("session_invalid")
        const repository = await transaction.repository.findFirst({
          where: { id: input.repositoryId, removedAt: null },
          select: { id: true, defaultBranch: true },
        })
        if (!repository) return failure("repository_not_found")
        const result = await change(transaction, repository)
        if (!result.ok) return result
        const { id, version } = result.value
        await markReviewThreadRead(transaction, id, input.actor.userId, version)
        const thread = await transaction.reviewThread.findUniqueOrThrow({
          where: { id },
          include: collaborationInclude(input.actor.userId),
        })
        return success(finish(thread, result.value))
      },
      { isolationLevel: "Serializable" },
    )
  }

  return {
    async listPrototypeThreads(
      repositoryId: string,
      prototypeId: string,
      viewerId: string,
    ): Promise<Result<CollaborationThread[]>> {
      const result = await database.$transaction(
        async (transaction) => {
          const repository = await transaction.repository.findFirst({
            where: { id: repositoryId, removedAt: null },
            select: { id: true, defaultBranch: true },
          })
          if (!repository) return failure("repository_not_found")
          const prototype = await transaction.prototype.findFirst({
            where: eligibleReviewPrototype(repository, prototypeId),
            select: { id: true },
          })
          if (!prototype) return failure("prototype_not_found")
          const count = await countPrototypeComments(transaction, repositoryId, prototypeId)
          if (count > maximumPrototypeReviewComments) return failure("collection_too_large")
          const activity = await countPrototypeActivity(transaction, repositoryId, prototypeId)
          if (activity > maximumPrototypeReviewActivity) return failure("activity_too_large")
          const threads = await transaction.reviewThread.findMany({
            where: { repositoryId, prototypeId, AND: [viewableReviewThread(viewerId, new Date())] },
            include: collaborationInclude(viewerId),
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: maximumPrototypeReviewComments,
          })
          return success({ repository, threads })
        },
        { isolationLevel: "RepeatableRead" },
      )
      if (!result.ok) return result
      const repository = await database.repository.findFirst({
        where: {
          id: repositoryId,
          removedAt: null,
          defaultBranch: result.value.repository.defaultBranch,
          prototypes: { some: eligibleReviewPrototype(result.value.repository, prototypeId) },
        },
        select: { id: true },
      })
      return repository ? success(result.value.threads) : failure("repository_not_found")
    },

    createThread(
      input: Mutation & { buildNumber: number; body: string; anchor: Prisma.InputJsonValue },
    ) {
      return mutate(input, async (transaction, repository) => {
        const prototype = await transaction.prototype.findFirst({
          where: eligibleReviewPrototype(repository, input.prototypeId),
          select: { id: true },
        })
        if (!prototype) return failure("prototype_not_found")
        const build = await transaction.build.findFirst({
          where: { prototypeId: input.prototypeId, number: input.buildNumber, state: "successful" },
          select: { id: true },
        })
        if (!build) return failure("build_not_found")
        const unavailable = await checkCommentCapacity(transaction, input, repository)
        if (unavailable) return failure(unavailable)
        const thread = await transaction.reviewThread.create({
          data: {
            repositoryId: repository.id,
            prototypeId: prototype.id,
            buildId: build.id,
            anchor: input.anchor,
          },
        })
        const comment = await transaction.reviewComment.create({
          data: { threadId: thread.id, ...authorFields(input.actor), body: input.body },
        })
        await input.record(transaction, {
          kind: "comment",
          threadId: thread.id,
          commentId: comment.id,
          sourceId: comment.id,
        })
        return success({ id: thread.id, version: thread.collaborationVersion })
      })
    },

    createReply(input: Mutation & { threadId: number; body: string }) {
      return mutate(input, async (transaction, repository) => {
        const root = await findRoot(transaction, input, repository)
        if (!root) return failure("thread_not_found")
        const hidden = hiddenThreadFailure(root, input.actor, "thread_not_found")
        if (hidden) return failure(hidden)
        if (root.deletedAt) return failure("thread_deleted")
        if (root.thread.resolvedAt) return failure("thread_closed")
        const unavailable = await checkCommentCapacity(transaction, input, repository)
        if (unavailable) return failure(unavailable)
        if (!(await advanceThread(transaction, root.thread))) return failure("conflict")
        const comment = await transaction.reviewComment.create({
          data: {
            threadId: root.threadId,
            rootId: root.id,
            ...authorFields(input.actor),
            body: input.body,
          },
        })
        await input.record(transaction, {
          kind: "reply",
          threadId: root.threadId,
          commentId: comment.id,
          sourceId: comment.id,
        })
        return success({ id: root.threadId, version: root.thread.collaborationVersion + 1 })
      })
    },

    editComment(input: Mutation & { commentId: number; body: string; expectedBody?: string }) {
      return mutate(input, async (transaction, repository) => {
        const comment = await findMessage(transaction, input, repository)
        if (!comment) return failure("comment_not_found")
        const hidden = hiddenThreadFailure(
          comment.root ?? comment,
          input.actor,
          "comment_not_found",
        )
        if (hidden) return failure(hidden)
        if (comment.authorId !== input.actor.userId) return failure("comment_forbidden")
        if (comment.deletedAt) return failure("comment_deleted")
        if (input.expectedBody !== undefined && comment.body !== input.expectedBody) {
          return failure("conflict")
        }
        let version = comment.thread.collaborationVersion
        if (comment.body !== input.body) {
          if (!(await advanceThread(transaction, comment.thread))) return failure("conflict")
          version += 1
          await transaction.reviewComment.update({
            where: { id: comment.id },
            data: { body: input.body, editedAt: new Date() },
          })
          await input.record(transaction, {
            kind: "edited",
            threadId: comment.threadId,
            commentId: comment.id,
            sourceId: comment.id,
          })
        }
        return success({ id: comment.threadId, version })
      })
    },

    deleteComment(input: Mutation & { commentId: number }) {
      return mutateWith(
        input,
        async (transaction, repository) => {
          const redact: number[] = []
          const comment = await findMessage(transaction, input, repository)
          if (!comment) return failure("comment_not_found")
          const root = comment.root ?? comment
          if (comment.root) {
            const hidden = hiddenThreadFailure(comment.root, input.actor, "comment_not_found")
            if (hidden) return failure(hidden)
          }
          if (comment.authorId !== input.actor.userId) return failure("comment_forbidden")
          let version = comment.thread.collaborationVersion
          if (!comment.deletedAt) {
            if (!(await advanceThread(transaction, comment.thread))) return failure("conflict")
            version += 1
            const deletedAt = new Date()
            const learningRedactionActor = `human:${input.actor.login}`
            await transaction.reviewComment.update({
              where: { id: comment.id },
              data: {
                deletedAt,
                undoExpiresAt: new Date(deletedAt.getTime() + reviewUndoWindowMs),
                learningRedactionActor,
                learningRedactedAt: null,
              },
            })
            redact.push(comment.publicId)
            if (root === comment) {
              // Deleting a thread removes every reply from learning, even if the thread is restored.
              await transaction.reviewComment.updateMany({
                where: { rootId: comment.id, learningRedactionActor: null },
                data: { learningRedactionActor, learningRedactedAt: null },
              })
              const replies = await transaction.reviewComment.findMany({
                where: { rootId: comment.id, learningRedactedAt: null },
                select: { publicId: true },
                orderBy: { publicId: "asc" },
              })
              redact.push(...replies.map(({ publicId }) => publicId))
            }
            await input.record(transaction, {
              kind: "deleted",
              threadId: comment.threadId,
              commentId: comment.id,
              sourceId: comment.id,
            })
          }
          return success({ id: comment.threadId, version, redact })
        },
        (thread, change) => ({ thread, redact: change.redact ?? [] }),
      )
    },

    restoreComment(input: Mutation & { commentId: number }) {
      return mutate(input, async (transaction, repository) => {
        const comment = await findMessage(transaction, input, repository)
        if (!comment) return failure("comment_not_found")
        const root = comment.root ?? comment
        const hiddenRoot = Boolean(root.deletedAt && root.undoExpiresAt)
        if (hiddenRoot && root.authorId !== input.actor.userId) return failure("comment_not_found")
        if (comment.authorId !== input.actor.userId) return failure("comment_forbidden")
        let version = comment.thread.collaborationVersion
        if (!comment.deletedAt) return success({ id: comment.threadId, version })
        if (comment.root && hiddenRoot) return failure("thread_deleted")
        const now = new Date()
        if (!comment.undoExpiresAt || comment.undoExpiresAt <= now) return failure("undo_expired")
        if (!(await advanceThread(transaction, comment.thread))) return failure("conflict")
        version += 1
        const restored = await transaction.reviewComment.updateMany({
          where: { id: comment.id, deletedAt: { not: null }, undoExpiresAt: { gt: now } },
          data: { deletedAt: null, undoExpiresAt: null },
        })
        if (restored.count !== 1) return failure("conflict")
        await input.record(transaction, {
          kind: "restored",
          threadId: comment.threadId,
          commentId: comment.id,
          sourceId: comment.id,
        })
        return success({ id: comment.threadId, version })
      })
    },

    setResolution(input: Mutation & { threadId: number; resolved: boolean }) {
      return mutate(input, async (transaction, repository) => {
        const root = await findRoot(transaction, input, repository)
        if (!root) return failure("thread_not_found")
        const hidden = hiddenThreadFailure(root, input.actor, "thread_not_found")
        if (hidden) return failure(hidden)
        if (root.deletedAt) return failure("thread_deleted")
        let version = root.thread.collaborationVersion
        if (input.resolved !== Boolean(root.thread.resolvedAt)) {
          const unavailable = await checkActivityCapacity(transaction, input, repository)
          if (unavailable) return failure(unavailable)
          const occurredAt = new Date()
          const changed = await advanceThread(transaction, root.thread, {
            resolvedAt: input.resolved ? occurredAt : null,
            resolvedById: input.resolved ? input.actor.userId : null,
          })
          if (!changed) return failure("conflict")
          version += 1
          const transition = await transaction.reviewThreadResolutionEvent.create({
            data: {
              threadId: root.threadId,
              actorId: input.actor.userId,
              actorLogin: input.actor.login,
              actorName: input.actor.name,
              sequence: root.thread.activityVersion + 1,
              state: input.resolved ? "RESOLVED" : "REOPENED",
              occurredAt,
            },
          })
          await input.record(transaction, {
            kind: input.resolved ? "resolved" : "reopened",
            threadId: root.threadId,
            commentId: root.id,
            sourceId: transition.id,
          })
        }
        return success({ id: root.threadId, version })
      })
    },

    setReaction(
      input: Mutation & {
        commentId: number
        activityVersion: number
        add: boolean
        content: string
      },
    ) {
      return mutate(input, async (transaction, repository) => {
        const comment = await findMessage(transaction, input, repository)
        if (!comment) return failure("comment_not_found")
        const hidden = hiddenThreadFailure(
          comment.root ?? comment,
          input.actor,
          "comment_not_found",
        )
        if (hidden) return failure(hidden)
        if (comment.deletedAt) return failure("comment_deleted")
        const key = { commentId: comment.id, userId: input.actor.userId, content: input.content }
        const existing = await transaction.reviewReaction.findUnique({
          where: { commentId_userId_content: key },
          select: { id: true },
        })
        let version = comment.thread.collaborationVersion
        if (input.add === Boolean(existing)) return success({ id: comment.threadId, version })
        if (input.add) {
          const unavailable = await checkActivityCapacity(transaction, input, repository)
          if (unavailable) return failure(unavailable)
        }
        // Reactions change review activity without changing the source snapshot.
        if (
          version !== input.activityVersion ||
          !(await advanceThread(transaction, comment.thread, {
            activityVersion: comment.thread.activityVersion,
            updatedAt: comment.thread.updatedAt,
          }))
        ) {
          return failure("conflict")
        }
        version += 1
        if (existing) {
          await transaction.reviewReaction.delete({ where: { id: existing.id } })
        } else {
          const reaction = await transaction.reviewReaction.create({ data: key })
          await input.record(transaction, {
            kind: "reaction",
            content: input.content,
            threadId: comment.threadId,
            commentId: comment.id,
            sourceId: reaction.id,
          })
        }
        return success({ id: comment.threadId, version })
      })
    },

    markThreadRead(input: Mutation & { threadId: number; activityVersion: number | null }) {
      return mutate(input, async (transaction, repository) => {
        const root = await findRoot(transaction, input, repository)
        if (!root) return failure("thread_not_found")
        const hidden = hiddenThreadFailure(root, input.actor, "thread_not_found")
        if (hidden) return failure(hidden)
        if (
          input.activityVersion !== null &&
          input.activityVersion > root.thread.collaborationVersion
        ) {
          return failure("conflict")
        }
        return success({ id: root.threadId, version: input.activityVersion })
      })
    },
  }
}
