import type { RequestHandler } from "express"
import { z } from "zod"

import type { CurrentSessionDependencies } from "../../../../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../../../../product/types.ts"
import { createCollaborationHandlers } from "../../../../../review-comments/collaboration-handlers/index.ts"
import { readReviewIdentifiers } from "../../../../../review-comments/read-review-identifiers/index.ts"
import { presentReviewThreadComments } from "../../../../../review-comments/present-review-thread-comments/index.ts"

const bodySchema = z.object({ review_comment: z.object({ body: z.unknown() }).strict() }).strict()

export function patch(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
): RequestHandler {
  return createCollaborationHandlers(session, review).handle("change", async (input, request) => {
    const identifiers = readReviewIdentifiers(request, ["commentId"])
    const body = bodySchema.safeParse(request.body)
    if (!identifiers || !body.success) return null
    const thread = await review.reviewComments.editComment({
      ...input,
      commentId: Number(identifiers.commentId),
      body: body.data.review_comment.body,
    })
    const comments = presentReviewThreadComments(thread, input.actor.userId)
    const changed = comments.find((comment) => comment.id === Number(identifiers.commentId))
    if (!changed) throw new Error("The changed review comment is missing from its thread.")
    return { comments: changed.kind === "root" ? [changed] : [changed, comments[0]] }
  })
}
