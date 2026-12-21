import type { Logger } from "pino"

import type { Prisma, PrismaClient } from "../../../generated/prisma/client.ts"
import { LearningExecutionBusyError } from "../../../integrations/postgres/with-learning-execution-lock/errors.ts"
import { recordReviewAnalyticsActivity } from "../../analytics/record-event/index.ts"
import { classifyPrismaTransactionError } from "../../../integrations/prisma/classify-transaction-error/index.ts"
import { createReviewCommentRepository } from "../../../repositories/review-comments/create-review-comment-repository/index.ts"
import type { ReviewPersistenceFailure } from "../../../repositories/review-comments/types.ts"
import { recordReviewFeedback } from "../../learning/record-review-feedback/index.ts"
import { recordReviewerVerification } from "../../learning/record-reviewer-verification/index.ts"
import { runWithBoundedRetries } from "../../identity/run-with-bounded-retries/index.ts"
import { applyReviewActivity } from "../apply-review-activity/index.ts"
import { reviewMentionLogins } from "../create-review-mention-directory/index.ts"
import { ReviewCommentError } from "../errors.ts"
import { parseReviewAnchor } from "../parse-review-anchor/index.ts"
import { parseReviewBody } from "../parse-review-body/index.ts"
import { projectReviewThread } from "../project-review-thread/index.ts"
import { serializeReviewThread } from "../serialize-review-thread/index.ts"
import { serializeReviewCollaboration } from "../serialize-review-collaboration/index.ts"
import type { ReviewCommentService, ReviewMentionRecipient, ReviewMutationScope } from "../types.ts"

function persistenceError(reason: ReviewPersistenceFailure): ReviewCommentError {
  switch (reason) {
    case "activity_full":
      return new ReviewCommentError(
        "unprocessable",
        "This prototype has reached the review activity limit of 20,000 resolution changes and reactions.",
      )
    case "activity_too_large":
      return new ReviewCommentError(
        "unprocessable",
        "This prototype exceeds the review activity limit of 20,000 resolution changes and reactions.",
      )
    case "collection_full":
      return new ReviewCommentError(
        "unprocessable",
        "This prototype has reached the review collection limit of 5,000 comments.",
      )
    case "collection_too_large":
      return new ReviewCommentError(
        "unprocessable",
        "This prototype exceeds the review collection limit of 5,000 comments.",
      )
    case "comment_forbidden":
      return new ReviewCommentError("forbidden", "Only the comment author may change it.")
    case "comment_deleted":
      return new ReviewCommentError("unprocessable", "Deleted review comments cannot be edited.")
    case "thread_closed":
      return new ReviewCommentError(
        "unprocessable",
        "Resolved review threads must be reopened before replying.",
      )
    case "thread_deleted":
      return new ReviewCommentError(
        "unprocessable",
        "Deleted review threads cannot receive replies.",
      )
    case "conflict":
      return new ReviewCommentError("conflict", "The review thread changed. Try again.")
    case "build_not_found":
      return new ReviewCommentError("not_found", "Successful Build not found.")
    case "comment_not_found":
      return new ReviewCommentError("not_found", "Review comment not found.")
    case "prototype_not_found":
      return new ReviewCommentError("not_found", "Reviewable prototype not found.")
    case "repository_not_found":
      return new ReviewCommentError("not_found", "Repository not found.")
    case "session_invalid":
      return new ReviewCommentError("unauthorized", "Sign in to continue.")
    case "thread_not_found":
      return new ReviewCommentError("not_found", "Review thread not found.")
    case "undo_expired":
      return new ReviewCommentError(
        "unprocessable",
        "This comment can no longer be restored. Undo lasts 24 hours.",
      )
  }
}

function presentToActor(
  thread: Parameters<typeof serializeReviewCollaboration>[0],
  actorId: string,
) {
  const presented = serializeReviewCollaboration(thread, actorId)
  if (!presented) throw new ReviewCommentError("not_found", "Review thread not found.")
  return presented
}

async function runReviewMutation<Result>(operation: () => Promise<Result>): Promise<Result> {
  try {
    return await runWithBoundedRetries(
      () => operation(),
      (error) => classifyPrismaTransactionError(error) === "retryable",
    )
  } catch (error) {
    if (classifyPrismaTransactionError(error) === "retryable") {
      throw new ReviewCommentError("conflict", "The review thread changed. Try again.")
    }
    throw error
  }
}

export function createReviewCommentService(
  database: Pick<PrismaClient, "$transaction" | "repository">,
  authorizeMutation: (
    transaction: Prisma.TransactionClient,
    sessionDigest: string,
    userId: string,
    repositoryId: string,
  ) => Promise<boolean>,
  options: {
    redaction?: {
      onDeleted: (input: {
        repositoryId: string
        commentId: number
        actorLogin: string
      }) => Promise<void>
      // Redaction runs after the deletion commits, so its failure is logged rather than thrown.
      logger: Pick<Logger, "error">
    }
    deploymentReviewConsent?: boolean
    withDeleteLock?: <T>(operation: () => Promise<T>) => Promise<T>
    resolveMentions?: (
      input: ReviewMutationScope & { commentId?: number },
      logins: string[],
    ) => Promise<{ mentions: ReviewMentionRecipient[]; expectedBody?: string }>
  } = {},
): ReviewCommentService {
  const repository = createReviewCommentRepository(database)
  function collaborators(input: ReviewMutationScope, mentions?: ReviewMentionRecipient[]) {
    return {
      authorize: (transaction: Prisma.TransactionClient) =>
        authorizeMutation(transaction, input.sessionDigest, input.actor.userId, input.repositoryId),
      record: async (
        transaction: Prisma.TransactionClient,
        activity: Parameters<typeof applyReviewActivity>[2],
      ) => {
        await applyReviewActivity(transaction, input.actor, activity, mentions)
        const { kind, sourceId, threadId } = activity
        if (kind === "comment" || kind === "reply" || kind === "resolved" || kind === "reopened") {
          await recordReviewAnalyticsActivity(transaction, {
            repositoryId: input.repositoryId,
            prototypeId: input.prototypeId,
            kind,
            sourceId,
            threadId,
          })
        }
        if (kind === "comment" || kind === "reply") {
          await recordReviewFeedback(transaction, {
            deploymentConsent: options.deploymentReviewConsent,
            threadId,
            reply: kind === "reply",
            givenAt: new Date(),
          })
        }
        if (kind === "resolved") {
          await recordReviewerVerification(transaction, {
            deploymentConsent: options.deploymentReviewConsent,
            threadId,
            resolverId: input.actor.userId,
            verifiedAt: new Date(),
          })
        }
      },
    }
  }
  async function resolveMentions(
    input: ReviewMutationScope & { commentId?: number },
    body: string,
  ) {
    const logins = reviewMentionLogins(body)
    return (await options.resolveMentions?.(input, logins)) ?? { mentions: [] }
  }
  return {
    async listPrototypeThreads(repositoryId, prototypeId, viewerId) {
      const result = await repository.listPrototypeThreads(
        repositoryId,
        prototypeId,
        viewerId ?? "00000000-0000-0000-0000-000000000000",
      )
      if (!result.ok) throw persistenceError(result.reason)
      const now = new Date()
      return result.value.flatMap((thread) => {
        const presented = viewerId
          ? serializeReviewCollaboration(thread, viewerId, now)
          : projectReviewThread(serializeReviewThread(thread), undefined, now)
        return presented ? [presented] : []
      })
    },
    async createThread(input) {
      const body = parseReviewBody(input.body)
      const anchor = parseReviewAnchor(input.anchor) as unknown as Prisma.InputJsonValue
      const { mentions } = await resolveMentions(input, body)
      const result = await runReviewMutation(() =>
        repository.createThread({
          ...input,
          body,
          anchor,
          ...collaborators(input, mentions),
        }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async createReply(input) {
      const body = parseReviewBody(input.body)
      const { mentions } = await resolveMentions(input, body)
      const result = await runReviewMutation(() =>
        repository.createReply({
          ...input,
          body,
          ...collaborators(input, mentions),
        }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async editComment(input) {
      const body = parseReviewBody(input.body)
      const { mentions, expectedBody } = await resolveMentions(input, body)
      const result = await runReviewMutation(() =>
        repository.editComment({
          ...input,
          body,
          expectedBody,
          ...collaborators(input, mentions),
        }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async deleteComment(input) {
      function operation() {
        return runReviewMutation(() =>
          repository.deleteComment({
            ...input,
            ...collaborators(input),
          }),
        )
      }
      let result
      try {
        result = options.withDeleteLock
          ? await options.withDeleteLock(operation)
          : await operation()
      } catch (error) {
        if (error instanceof LearningExecutionBusyError) {
          throw new ReviewCommentError(
            "conflict",
            "A learning operation is using review comments. Try again.",
          )
        }
        throw error
      }
      if (!result.ok) throw persistenceError(result.reason)
      const thread = presentToActor(result.value.thread, input.actor.userId)
      const { redaction } = options
      if (redaction) {
        for (const commentId of result.value.redact) {
          try {
            await redaction.onDeleted({
              repositoryId: input.repositoryId,
              commentId,
              actorLogin: input.actor.login,
            })
          } catch (error) {
            // Scheduled recovery requeues redaction for deleted review comments.
            redaction.logger.error(
              {
                repositoryId: input.repositoryId,
                commentId,
                errorType: error instanceof Error ? error.name : "UnknownError",
              },
              "Learning redaction failed after the review comment was deleted.",
            )
          }
        }
      }
      return thread
    },
    async restoreComment(input) {
      const result = await runReviewMutation(() =>
        repository.restoreComment({ ...input, ...collaborators(input) }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async setResolution(input) {
      const result = await runReviewMutation(() =>
        repository.setResolution({
          ...input,
          ...collaborators(input),
        }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async setReaction(input) {
      const result = await runReviewMutation(() =>
        repository.setReaction({ ...input, ...collaborators(input) }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
    async markThreadRead(input) {
      const result = await runReviewMutation(() =>
        repository.markThreadRead({ ...input, ...collaborators(input) }),
      )
      if (!result.ok) throw persistenceError(result.reason)
      return presentToActor(result.value, input.actor.userId)
    },
  }
}
