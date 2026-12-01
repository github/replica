import type { RequestHandler } from "express"

import type { CurrentSessionDependencies } from "../../../../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../../../../product/types.ts"
import { createCollaborationHandlers } from "../../../../../review-comments/collaboration-handlers/index.ts"
import { readReviewIdentifiers } from "../../../../../review-comments/read-review-identifiers/index.ts"
import { presentReviewThreadComments } from "../../../../../review-comments/present-review-thread-comments/index.ts"

export function delete_(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
): RequestHandler {
  return createCollaborationHandlers(session, review).handle("change", async (input, request) => {
    const identifiers = readReviewIdentifiers(request, ["commentId"])
    if (!identifiers) return null
    const thread = await review.reviewComments.deleteComment({
      ...input,
      commentId: Number(identifiers.commentId),
    })
    const comments = presentReviewThreadComments(thread, input.actor.userId)
    const changed = comments.find((comment) => comment.id === Number(identifiers.commentId))
    if (!changed) throw new Error("The changed review comment is missing from its thread.")
    return { comments: changed.kind === "root" ? [changed] : [changed, comments[0]] }
  })
}
