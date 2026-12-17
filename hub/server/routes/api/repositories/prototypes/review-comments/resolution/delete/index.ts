import type { RequestHandler } from "express"

import type { CurrentSessionDependencies } from "../../../../../auth/types.ts"
import type { ReviewRouteDependencies } from "../../../../../product/types.ts"
import { handleReviewRequest } from "../../../../../review-comments/handle-review-request/index.ts"
import { readReviewIdentifiers } from "../../../../../review-comments/read-review-identifiers/index.ts"
import { presentReviewThreadComments } from "../../../../../review-comments/present-review-thread-comments/index.ts"

export function delete_(
  session: CurrentSessionDependencies,
  review: ReviewRouteDependencies,
): RequestHandler {
  return handleReviewRequest(session, review, "change", async (input, request) => {
    const identifiers = readReviewIdentifiers(request, ["threadId"])
    if (!identifiers) return null
    const thread = await review.reviewComments.setResolution({
      ...input,
      threadId: Number(identifiers.threadId),
      resolved: false,
    })
    return { comments: [presentReviewThreadComments(thread, input.actor.userId)[0]] }
  })
}
