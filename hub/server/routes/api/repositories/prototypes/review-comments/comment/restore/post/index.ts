import type { RequestHandler } from "express"

import type { CurrentSessionDependencies } from "../../../../../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../../../../../product/types.ts"
import { handleReviewRequest } from "../../../../../../review-comments/handle-review-request/index.ts"
import { readReviewIdentifiers } from "../../../../../../review-comments/read-review-identifiers/index.ts"
import { presentReviewThreadComments } from "../../../../../../review-comments/present-review-thread-comments/index.ts"

export function post(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
): RequestHandler {
  return handleReviewRequest(session, review, "change", async (input, request) => {
    const identifiers = readReviewIdentifiers(request, ["commentId"])
    if (!identifiers) return null
    const commentId = Number(identifiers.commentId)
    const thread = await review.reviewComments.restoreComment({ ...input, commentId })
    const comments = presentReviewThreadComments(thread, input.actor.userId)
    const changed = comments.find((comment) => comment.id === commentId)
    if (!changed) throw new Error("The restored review comment is missing from its thread.")
    return { comments: changed.kind === "root" ? [changed] : [changed, comments[0]] }
  })
}
