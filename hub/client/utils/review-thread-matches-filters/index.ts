import type { ReviewThread } from "@utils/review-comment/types"
import { reviewRoutesMatch } from "@utils/review-routes-match"

import type { ReviewThreadFilterContext } from "./types"

export function reviewThreadMatchesFilters(
  thread: ReviewThread,
  context: ReviewThreadFilterContext,
) {
  const { root } = thread
  const { filters } = context
  const liveReplies = thread.replies.filter((reply) => reply.deletedAt === null)
  if (!filters.showResolved && root.resolvedAt !== null) return false
  if (!filters.showRead && !thread.unread) return false
  if (
    filters.onlyMine &&
    ![root, ...liveReplies].some(
      (comment) => comment.author.login.toLowerCase() === context.viewerLogin.toLowerCase(),
    )
  ) {
    return false
  }
  if (
    filters.currentBuildOnly &&
    (context.selectedDraftRevisionId != null
      ? root.draftRevisionId !== context.selectedDraftRevisionId
      : root.buildNumber !== context.selectedBuildNumber)
  )
    return false
  if (
    filters.participant !== null &&
    !thread.participants.some(
      (participant) => participant.login.toLowerCase() === filters.participant?.toLowerCase(),
    )
  ) {
    return false
  }

  if (
    filters.currentPageOnly &&
    context.route !== null &&
    !reviewRoutesMatch(root.anchor.route, context.route, context.mount)
  ) {
    return false
  }

  const query = filters.search.trim().toLowerCase()
  if (!query) return true

  const anchorContext =
    root.anchor.kind === "element"
      ? [root.anchor.accessibleName, root.anchor.selectedText, root.anchor.tagName]
      : root.anchor.elements.flatMap((element) => [
          element.accessibleName,
          element.textExcerpt,
          element.tagName,
          element.role,
        ])

  return [
    root.body ?? "",
    root.author.login,
    root.author.name ?? "",
    root.buildNumber?.toString() ?? "",
    ...liveReplies.flatMap((reply) => [
      reply.body ?? "",
      reply.author.login,
      reply.author.name ?? "",
    ]),
    ...anchorContext,
  ]
    .join("\n")
    .toLowerCase()
    .includes(query)
}
