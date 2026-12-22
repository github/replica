import { createHash } from "node:crypto"

import express from "express"
import type { Request, RequestHandler, Response } from "express"
import { z } from "zod"

import type { CanvasAuthorization } from "../../../../domains/canvas/authorization/index.ts"
import { createRealtimeTicket } from "../../../../domains/canvas/create-realtime-ticket/index.ts"
import { parseReviewAnchor } from "../../../../domains/review-comments/parse-review-anchor/index.ts"
import { serializeReviewCollaboration } from "../../../../domains/review-comments/serialize-review-collaboration/index.ts"
import type {
  ReviewCommentService,
  ReviewMutationScope,
  ReviewThread,
} from "../../../../domains/review-comments/types.ts"
import type { PrismaClient } from "../../../../generated/prisma/client.ts"
import { readIsoMicroseconds } from "../../../../utils/read-iso-microseconds/index.ts"
import { isHubGeneratedBranch } from "../../../../utils/is-hub-generated-branch/index.ts"
import { GitHubProviderRequestError } from "../../../../integrations/github/errors.ts"
import { noteListMaximum } from "../../../../domains/improvement-notes/constants.ts"
import { listImprovementNotes } from "../../../../repositories/improvement-notes/list-improvement-notes/index.ts"
import { eligibleReviewPrototype } from "../../../../repositories/review-comments/collaboration-queries/index.ts"
import { findPrototypeReviewThread } from "../../../../repositories/review-comments/find-prototype-review-thread/index.ts"
import { listRepositoryReviewThreads } from "../../../../repositories/review-comments/list-repository-review-threads/index.ts"
import { listReviewThreadSummaries } from "../../../../repositories/review-comments/list-review-thread-summaries/index.ts"
import type { ProductRouteDependencies } from "../../product/types.ts"
import { respondReviewError } from "../../review-comments/respond-review-error/index.ts"
import type {
  CanvasComment,
  CanvasCommentChange,
  CanvasCommentCollection,
  CanvasCommentSummary,
  CanvasImprovementNote,
  CanvasMentionCandidates,
  CanvasPrototypeReference,
  CanvasRealtimeTicket,
  CanvasRepositoryComment,
  CanvasSummaryPage,
  CanvasThreadPage,
} from "../contracts.ts"
import { authorizeCanvasRequest, type CanvasScope } from "../authorize-canvas-request/index.ts"
import { confirmCanvasRead } from "../confirm-canvas-read/index.ts"
import { findCanvasAvatars } from "../find-canvas-avatars/index.ts"
import { presentCanvasImprovementNote } from "../present-canvas-improvement-note/index.ts"
import { presentCanvasReviewThread } from "../present-canvas-review-thread/index.ts"
import {
  recordParameter,
  reaction,
  feedQuery,
  threadQuery,
  summaryQuery,
  candidateQuery,
  createBody,
  messageBody,
  reactionAdd,
  reactionRemove,
  reactionRemoveQuery,
  readBody,
  responseLimit,
} from "./constants.ts"

type Scope = CanvasScope
interface Context {
  scope: Scope
  prototype: NonNullable<Scope["prototype"]>
  mutation: ReviewMutationScope
  /** Finds the GitHub avatars of the threads' authors. */
  avatars: (threads: ReviewThread[]) => Promise<Avatars>
}

function fail(response: Response, code: number, error: string) {
  response.status(code).json({ error })
}

function invalid(response: Response) {
  fail(response, 400, "Invalid Canvas request.")
}

function prototypeReference(prototype: {
  canvasId: number
  name: string | null
  branchName: string
}): CanvasPrototypeReference {
  return { id: prototype.canvasId, name: prototype.name, branch: prototype.branchName }
}

type Avatars = ReadonlyMap<string, string>

function canWrite(scope: CanvasScope) {
  return ["write", "maintain", "admin"].includes(scope.permission)
}

function threadAuthors(threads: ReviewThread[]) {
  return threads.flatMap((thread) => [
    thread.root.author.userId,
    ...thread.replies.map((reply) => reply.author.userId),
    ...(thread.resolvedBy ? [thread.resolvedBy.userId] : []),
  ])
}

/** Merges comments and notes newest first, as the Rails feed did. */
function newestFirst<Item extends { createdAt: string; id: number }>(items: Item[]) {
  return items.sort(
    (left, right) => right.createdAt.localeCompare(left.createdAt) || right.id - left.id,
  )
}

function flatten(thread: ReviewThread, viewerId: string, avatars: Avatars): CanvasComment[] {
  const { root, replies } = presentCanvasReviewThread(thread, viewerId, avatars)
  return [root, ...replies]
}

/**
 * Hub stores milliseconds, so rounding an inclusive lower or exclusive upper bound up keeps
 * exactly the records the client's microsecond bound selects.
 */
function roundUpToMillisecond(value: string) {
  return new Date(Number((readIsoMicroseconds(value) + 999n) / 1000n))
}

function encodeCursor(parts: (string | number)[]) {
  return Buffer.from(parts.join("|")).toString("base64url")
}

function decodeCursor(cursor: string) {
  return Buffer.from(cursor, "base64url").toString("utf8").split("|")
}

/** Binds a cursor to the request it continues, so replaying it elsewhere is rejected. */
function cursorBinding(parts: (string | number | undefined)[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 22)
}

/**
 * Sends the largest page of complete records that fits the response budget, so a large page
 * shrinks rather than failing. Only a single record that cannot fit returns 413.
 */
function sendFitted(response: Response, total: number, render: (count: number) => unknown) {
  function fits(count: number) {
    return Buffer.byteLength(JSON.stringify(render(count))) <= responseLimit
  }
  let low = 0
  let high = total
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle - 1
  }
  if ((total > 0 && low === 0) || !fits(low)) {
    fail(response, 413, "A review record is too large to return.")
    return
  }
  response.json(render(low))
}

/**
 * Serves review comments to the canvas extension with its connection token, using the same
 * review service, permissions and change notifications as Hub's review pages.
 */
export function canvasReviewRoutes(input: {
  applicationOrigin: string
  load: () => Promise<{ prisma: PrismaClient; authority: CanvasAuthorization }>
  limit: (operation: string, maximum: number) => RequestHandler
  product: Pick<
    ProductRouteDependencies,
    "searchReviewMentions" | "isPrototypeReviewable" | "isRepositoryVisible"
  > & {
    canvasReviewComments: ReviewCommentService
  }
}) {
  const router = express.Router({ mergeParams: true })
  const reviews = input.product.canvasReviewComments
  const json = express.json({ limit: "32kb", strict: true })
  const mutationLimit = input.limit("canvas-review-mutation", 120)

  function authorize(request: Request, response: Response, withPrototype: boolean) {
    return authorizeCanvasRequest(request, response, input.load, withPrototype)
  }

  function respond(run: (request: Request, response: Response) => Promise<void>): RequestHandler {
    return async (request, response, next) => {
      try {
        await run(request, response)
      } catch (error) {
        if (error instanceof GitHubProviderRequestError) {
          fail(response, 503, "Repository access could not be verified. Try again.")
          return
        }
        if (!respondReviewError(error, response)) next(error)
      }
    }
  }

  async function avatarsFor(scope: Scope, userIds: Iterable<string>): Promise<Avatars> {
    const { prisma } = await input.load()
    return findCanvasAvatars(prisma, scope, userIds)
  }

  async function confirm(response: Response, scope: Scope) {
    const { prisma } = await input.load()
    return confirmCanvasRead(response, prisma, input.product.isRepositoryVisible, scope)
  }

  function repositoryScoped(
    run: (request: Request, response: Response, scope: Scope) => Promise<void>,
  ) {
    return respond(async (request, response) => {
      const scope = await authorize(request, response, false)
      if (scope) await run(request, response, scope)
    })
  }

  function prototypeScoped(
    run: (request: Request, response: Response, context: Context) => Promise<void> | void,
  ) {
    return respond(async (request, response) => {
      const scope = await authorize(request, response, true)
      if (!scope?.prototype) return
      const { userId, login, name } = scope.viewer
      await run(request, response, {
        scope,
        prototype: scope.prototype,
        avatars: (threads) => avatarsFor(scope, threadAuthors(threads)),
        mutation: {
          sessionDigest: scope.tokenDigest,
          repositoryId: scope.repository.id,
          prototypeId: scope.prototype.id,
          actor: { userId, login, name },
        },
      })
    })
  }

  function change(response: Response, comments: CanvasComment[], status = 200) {
    response.status(status).json({ comments } satisfies CanvasCommentChange)
  }

  const prototypePath = "/prototypes/:prototypeId/review_comments"

  router.get(
    "/review_comments",
    repositoryScoped(async (request, response, scope) => {
      const query = feedQuery.safeParse(request.query)
      if (!query.success) return invalid(response)
      const filter = query.data.improvement_notes
      const { prisma } = await input.load()
      const [threads, notes] = await prisma.$transaction(
        async (transaction) => [
          filter === "only"
            ? []
            : await listRepositoryReviewThreads(transaction, scope.repository, scope.viewer.userId),
          filter === "exclude"
            ? []
            : await listImprovementNotes(
                transaction,
                {
                  prototype: eligibleReviewPrototype(scope.repository),
                },
                noteListMaximum,
              ),
        ],
        { isolationLevel: "RepeatableRead" },
      )
      const now = new Date()
      const serialized = threads.flatMap((stored) => {
        const thread = serializeReviewCollaboration(stored, scope.viewer.userId, now)
        return thread ? [{ prototype: prototypeReference(stored.prototype), thread }] : []
      })
      const avatars = await avatarsFor(scope, [
        ...threadAuthors(serialized.map(({ thread }) => thread)),
        ...notes.map(({ authorId }) => authorId),
      ])
      const viewer = { userId: scope.viewer.userId, canWrite: canWrite(scope) }
      const comments = newestFirst<CanvasRepositoryComment>([
        ...serialized.flatMap(({ prototype, thread }) =>
          flatten(thread, scope.viewer.userId, avatars).map((comment) => ({
            ...comment,
            prototype,
          })),
        ),
        ...notes.map((note) => ({
          ...presentCanvasImprovementNote(note, viewer, avatars),
          prototype: prototypeReference(note.prototype),
        })),
      ])
      if (!(await confirm(response, scope))) return
      response.json({
        comments,
        nextCursor: null,
        hasMore: false,
      } satisfies CanvasCommentCollection<CanvasRepositoryComment>)
    }),
  )

  router.get(
    "/review_comment_summaries",
    repositoryScoped(async (request, response, scope) => {
      const query = summaryQuery.safeParse(request.query)
      if (!query.success) return invalid(response)
      const summaryBinding = cursorBinding([
        scope.repository.id,
        scope.viewer.userId,
        query.data.resolution,
        query.data.from,
        query.data.to,
      ])
      let after: { createdAt: Date; publicId: number } | undefined
      if (query.data.cursor) {
        const [binding, createdAt, publicId, extra] = decodeCursor(query.data.cursor)
        const parsed = {
          createdAt: z.iso.datetime().safeParse(createdAt),
          publicId: recordParameter.safeParse(publicId),
        }
        if (
          binding !== summaryBinding ||
          extra !== undefined ||
          !parsed.createdAt.success ||
          !parsed.publicId.success
        )
          return invalid(response)
        after = { createdAt: new Date(parsed.createdAt.data), publicId: parsed.publicId.data }
      }
      const { prisma } = await input.load()
      const records = await listReviewThreadSummaries(prisma, scope.repository, {
        resolution: query.data.resolution,
        from: query.data.from ? roundUpToMillisecond(query.data.from) : undefined,
        to: query.data.to ? roundUpToMillisecond(query.data.to) : undefined,
        after,
        take: query.data.pageSize + 1,
      })
      const more = records.length > query.data.pageSize
      const comments = records.slice(0, query.data.pageSize).map((record): CanvasCommentSummary => {
        const anchor = parseReviewAnchor(record.thread.anchor)
        const prototype = record.thread.prototype
        return {
          id: record.publicId,
          body: record.body,
          authorLogin: record.authorLogin,
          createdAt: record.createdAt.toISOString(),
          editedAt: record.editedAt?.toISOString() ?? null,
          prototype: prototypeReference(prototype),
          buildNumber: record.thread.build.number,
          buildPath: `/repositories/${scope.repository.id}/prototypes/${prototype.id}?build=${record.thread.build.number}`,
          resolvedAt: record.thread.resolvedAt?.toISOString() ?? null,
          replyCount: record._count.replies,
          targetContext:
            anchor.kind === "element"
              ? {
                  kind: "element",
                  route: anchor.route,
                  accessibleName: anchor.accessibleName,
                  tagName: anchor.tagName,
                  selectedText: anchor.selectedText,
                }
              : {
                  kind: "area",
                  route: anchor.route,
                  elements: anchor.elements.map(
                    ({ accessibleName, tagName, role, textExcerpt }) => ({
                      accessibleName,
                      tagName,
                      role,
                      textExcerpt,
                    }),
                  ),
                },
          screenshotReference: null,
        }
      })
      if (!(await confirm(response, scope))) return
      sendFitted(response, comments.length, (count): CanvasSummaryPage => {
        const last = comments[count - 1]
        const hasMore = last !== undefined && (more || count < comments.length)
        return {
          comments: comments.slice(0, count),
          hasMore,
          nextCursor: hasMore ? encodeCursor([summaryBinding, last.createdAt, last.id]) : null,
        }
      })
    }),
  )

  router.get(
    prototypePath,
    prototypeScoped(async (request, response, { scope, prototype }) => {
      const query = feedQuery.safeParse(request.query)
      if (!query.success) return invalid(response)
      const filter = query.data.improvement_notes
      // A discovered branch that isn't registered yet has no Hub threads; the extension still shows
      // its local drafts, so it gets an empty feed rather than an error.
      const unregistered =
        prototype.registeredAt === null &&
        prototype.branchName !== scope.repository.defaultBranch &&
        !isHubGeneratedBranch(prototype.branchName)
      const threads =
        unregistered || filter === "only"
          ? []
          : await reviews.listPrototypeThreads(
              scope.repository.id,
              prototype.id,
              scope.viewer.userId,
            )
      const { prisma } = await input.load()
      const notes =
        unregistered || filter === "exclude"
          ? []
          : await listImprovementNotes(prisma, { prototype: { id: prototype.id } }, noteListMaximum)
      const avatars = await avatarsFor(scope, [
        ...threadAuthors(threads),
        ...notes.map(({ authorId }) => authorId),
      ])
      const viewer = { userId: scope.viewer.userId, canWrite: canWrite(scope) }
      const comments: (CanvasComment | CanvasImprovementNote)[] = threads.flatMap((thread) =>
        flatten(thread, scope.viewer.userId, avatars),
      )
      if (filter !== "exclude") {
        comments.push(...notes.map((note) => presentCanvasImprovementNote(note, viewer, avatars)))
        newestFirst(comments)
      }
      if (!(await confirm(response, scope))) return
      response.json({
        comments,
        nextCursor: null,
        hasMore: false,
      } satisfies CanvasCommentCollection<CanvasComment | CanvasImprovementNote>)
    }),
  )

  router.post(
    prototypePath,
    mutationLimit,
    json,
    prototypeScoped(async (request, response, { mutation, avatars }) => {
      const body = createBody.safeParse(request.body)
      if (!body.success) return invalid(response)
      const thread = await reviews.createThread({
        ...mutation,
        buildNumber: body.data.review_comment.build_number,
        body: body.data.review_comment.body,
        anchor: body.data.review_comment.anchor,
      })
      change(
        response,
        [presentCanvasReviewThread(thread, mutation.actor.userId, await avatars([thread])).root],
        201,
      )
    }),
  )

  router.patch(
    `${prototypePath}/:commentId`,
    mutationLimit,
    json,
    prototypeScoped(async (request, response, { mutation, avatars }) => {
      const commentId = recordParameter.safeParse(request.params.commentId)
      const body = messageBody.safeParse(request.body)
      if (!commentId.success || !body.success) return invalid(response)
      const thread = await reviews.editComment({
        ...mutation,
        commentId: commentId.data,
        body: body.data.review_comment.body,
      })
      changed(
        response,
        flatten(thread, mutation.actor.userId, await avatars([thread])),
        commentId.data,
      )
    }),
  )

  router.delete(
    `${prototypePath}/:commentId`,
    mutationLimit,
    prototypeScoped(async (request, response, { mutation, avatars }) => {
      const commentId = recordParameter.safeParse(request.params.commentId)
      if (!commentId.success) return invalid(response)
      const thread = await reviews.deleteComment({ ...mutation, commentId: commentId.data })
      changed(
        response,
        flatten(thread, mutation.actor.userId, await avatars([thread])),
        commentId.data,
      )
    }),
  )

  router.post(
    `${prototypePath}/:commentId/restore`,
    mutationLimit,
    prototypeScoped(async (request, response, { mutation, avatars }) => {
      const commentId = recordParameter.safeParse(request.params.commentId)
      if (!commentId.success) return invalid(response)
      const thread = await reviews.restoreComment({ ...mutation, commentId: commentId.data })
      changed(
        response,
        flatten(thread, mutation.actor.userId, await avatars([thread])),
        commentId.data,
      )
    }),
  )

  function changed(response: Response, comments: CanvasComment[], id: number) {
    const comment = comments.find((value) => value.id === id)
    if (!comment) throw new Error("The changed review comment is missing from its thread.")
    change(response, comment.kind === "root" ? [comment] : [comment, comments[0]!])
  }

  router.post(
    `${prototypePath}/:threadId/replies`,
    mutationLimit,
    json,
    prototypeScoped(async (request, response, { mutation, avatars }) => {
      const threadId = recordParameter.safeParse(request.params.threadId)
      const body = messageBody.safeParse(request.body)
      if (!threadId.success || !body.success) return invalid(response)
      const thread = await reviews.createReply({
        ...mutation,
        threadId: threadId.data,
        body: body.data.review_comment.body,
      })
      const { root, replies } = presentCanvasReviewThread(
        thread,
        mutation.actor.userId,
        await avatars([thread]),
      )
      const reply = replies.at(-1)
      if (!reply) throw new Error("The new review reply is missing from its thread.")
      change(response, [reply, root], 201)
    }),
  )

  function resolution(resolved: boolean) {
    return prototypeScoped(async (request, response, { mutation, avatars }) => {
      const threadId = recordParameter.safeParse(request.params.threadId)
      if (!threadId.success) return invalid(response)
      const thread = await reviews.setResolution({
        ...mutation,
        threadId: threadId.data,
        resolved,
      })
      change(response, [
        presentCanvasReviewThread(thread, mutation.actor.userId, await avatars([thread])).root,
      ])
    })
  }
  router.post(`${prototypePath}/:threadId/resolution`, mutationLimit, resolution(true))
  router.delete(`${prototypePath}/:threadId/resolution`, mutationLimit, resolution(false))

  function read(marked: boolean) {
    return prototypeScoped(async (request, response, { mutation, avatars }) => {
      const threadId = recordParameter.safeParse(request.params.threadId)
      const body = marked ? readBody.safeParse(request.body) : null
      if (!threadId.success || body?.success === false) return invalid(response)
      const thread = await reviews.markThreadRead({
        ...mutation,
        threadId: threadId.data,
        activityVersion: body?.data?.review_thread_read.activity_version ?? null,
      })
      change(response, [
        presentCanvasReviewThread(thread, mutation.actor.userId, await avatars([thread])).root,
      ])
    })
  }
  router.post(`${prototypePath}/:threadId/read`, mutationLimit, json, read(true))
  router.delete(`${prototypePath}/:threadId/read`, mutationLimit, read(false))

  function react(add: boolean) {
    return prototypeScoped(async (request, response, { mutation, avatars }) => {
      const commentId = recordParameter.safeParse(request.params.commentId)
      const body = add
        ? reactionAdd.safeParse(request.body)
        : request.query.activity_version === undefined
          ? reactionRemove.safeParse(request.body)
          : reactionRemoveQuery.safeParse(request.query)
      if (!commentId.success || !body.success) return invalid(response)
      const value = body.data.review_comment_reaction
      const content = reaction.safeParse(
        "content" in value ? value.content : request.params.content,
      )
      if (!content.success) return invalid(response)
      const thread = await reviews.setReaction({
        ...mutation,
        commentId: commentId.data,
        content: content.data,
        activityVersion: value.activity_version,
        add,
      })
      const comments = flatten(thread, mutation.actor.userId, await avatars([thread]))
      change(
        response,
        comments.filter(({ id }) => id === thread.id || id === commentId.data),
        add ? 201 : 200,
      )
    })
  }
  router.post(`${prototypePath}/:commentId/reactions`, mutationLimit, json, react(true))
  router.delete(`${prototypePath}/:commentId/reactions/:content`, mutationLimit, json, react(false))

  router.get(
    `${prototypePath}/:threadId/thread`,
    prototypeScoped(async (request, response, { scope, prototype }) => {
      const threadId = recordParameter.safeParse(request.params.threadId)
      const query = threadQuery.safeParse(request.query)
      if (!threadId.success || !query.success) return invalid(response)
      const { prisma } = await input.load()
      const stored = await prisma.$transaction(
        (transaction) =>
          findPrototypeReviewThread(
            transaction,
            scope.repository,
            prototype.id,
            threadId.data,
            scope.viewer.userId,
          ),
        { isolationLevel: "RepeatableRead" },
      )
      const thread = stored && serializeReviewCollaboration(stored, scope.viewer.userId)
      if (!thread) return fail(response, 404, "Review thread not found.")
      const presented = presentCanvasReviewThread(
        thread,
        scope.viewer.userId,
        await avatarsFor(scope, threadAuthors([thread])),
      )
      const root = { ...presented.root, prototype: prototypeReference(prototype) }
      const replies = presented.replies.filter(({ deletedAt }) => deletedAt === null)
      const binding = cursorBinding([
        scope.repository.id,
        prototype.id,
        root.id,
        scope.viewer.userId,
      ])
      let offset = 0
      if (query.data.cursor) {
        const [received, activity, position, extra] = decodeCursor(query.data.cursor)
        const parsed = z.coerce.number().int().min(1).safeParse(position)
        if (
          received !== binding ||
          extra !== undefined ||
          !parsed.success ||
          !/^[1-9]\d*$/.test(activity ?? "")
        )
          return invalid(response)
        if (Number(activity) !== root.activityVersion || parsed.data > replies.length)
          return fail(response, 409, "The thread changed. Load it again from the first page.")
        offset = parsed.data
      }
      const remaining = replies.slice(offset, offset + query.data.pageSize)
      if (!(await confirm(response, scope))) return
      sendFitted(response, remaining.length, (count): CanvasThreadPage => {
        const end = offset + count
        const hasMore = end < replies.length
        return {
          root,
          replies: remaining.slice(0, count),
          replyCount: replies.length,
          hasMore,
          nextCursor: hasMore ? encodeCursor([binding, root.activityVersion, end]) : null,
        }
      })
    }),
  )

  router.post(
    "/prototypes/:prototypeId/realtime_ticket",
    input.limit("canvas-realtime-ticket", 60),
    prototypeScoped((_request, response, { scope, prototype }) => {
      const url = new URL("/api/realtime", input.applicationOrigin)
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
      response.json({
        url: url.href,
        protocol: createRealtimeTicket(
          { id: scope.grantId, tokenDigest: scope.tokenDigest },
          prototype.id,
        ),
        channel: `review:${scope.repository.id}:${prototype.id}`,
      } satisfies CanvasRealtimeTicket)
    }),
  )

  router.get(
    "/prototypes/:prototypeId/mention_candidates",
    input.limit("canvas-mention-search", 60),
    prototypeScoped(async (request, response, { scope, prototype }) => {
      const query = candidateQuery.safeParse(request.query)
      const { searchReviewMentions, isPrototypeReviewable } = input.product
      if (!query.success) return invalid(response)
      const candidates = searchReviewMentions
        ? await searchReviewMentions(
            scope.repository.id,
            prototype.id,
            query.data.q.toLowerCase(),
            scope.viewer.userId,
          )
        : []
      if (
        isPrototypeReviewable &&
        !(await isPrototypeReviewable(scope.repository.id, prototype.id))
      )
        return fail(response, 404, "Reviewable prototype not found.")
      if (!(await confirm(response, scope))) return
      response.json({ candidates } satisfies CanvasMentionCandidates)
    }),
  )

  return router
}
