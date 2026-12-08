import { reviewQuerySchema } from "../contracts"
import { ApiRequestError } from "../requests/api-request-error"

export function readReviewQuery(search: URLSearchParams) {
  const parsed = reviewQuerySchema.safeParse(Object.fromEntries(search))
  if (!parsed.success) throw new ApiRequestError(400, "The review filters are invalid.")
  const query = parsed.data
  return {
    commentId: query.comment ?? null,
    messageId: query.message ?? query.comment ?? null,
    notificationId: query.notification ?? null,
    filters: {
      search: query.commentSearch,
      currentBuildOnly: query.commentBuild === "1",
      currentPageOnly: query.commentPage === "1",
      showResolved: query.commentResolved === "1",
      showRead: query.commentUnread !== "1",
      onlyMine: query.commentMine === "1",
      participant: query.commentParticipant || null,
    },
  }
}
