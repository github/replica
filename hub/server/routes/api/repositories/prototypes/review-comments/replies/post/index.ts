import type { RequestHandler } from "express"
import { z } from "zod"

import type { CurrentSessionDependencies } from "../../../../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../../../../product/types.ts"
import { createCollaborationHandlers } from "../../../../../review-comments/collaboration-handlers/index.ts"
import { readReviewIdentifiers } from "../../../../../review-comments/read-review-identifiers/index.ts"
import { presentReviewThreadComments } from "../../../../../review-comments/present-review-thread-comments/index.ts"

const bodySchema = z.object({ review_comment: z.object({ body: z.unknown() }).strict() }).strict()

export function post(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
): RequestHandler {
  return createCollaborationHandlers(session, review).handle(
    "change",
    async (input, request) => {
      const identifiers = readReviewIdentifiers(request, ["threadId"])
      const body = bodySchema.safeParse(request.body)
      if (!identifiers || !body.success) return null
      const thread = await review.reviewComments.createReply({
        ...input,
        threadId: Number(identifiers.threadId),
        body: body.data.review_comment.body,
      })
      const comments = presentReviewThreadComments(thread, input.actor.userId)
      const reply = comments.at(-1)
      if (!reply || reply.kind !== "reply") {
        throw new Error("The new review reply is missing from its thread.")
      }
      return { comments: [reply, comments[0]] }
    },
    201,
  )
}
