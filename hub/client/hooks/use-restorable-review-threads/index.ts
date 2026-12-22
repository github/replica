import { useMemo } from "react"

import { useDeadlineClock } from "@hooks/use-deadline-clock"
import { listRestorableReviewThreads } from "@utils/group-review-comments-into-threads"
import type { ReviewComment } from "@utils/review-comment/types"

/** Lists the viewer's deleted threads that can still be restored, dropping each when Undo ends. */
export function useRestorableReviewThreads(comments: ReviewComment[]) {
  const deadlines = comments.flatMap((comment) =>
    comment.kind === "root" && comment.deletedAt && comment.undoExpiresAt
      ? [Date.parse(comment.undoExpiresAt)]
      : [],
  )
  const now = useDeadlineClock(deadlines)
  return useMemo(() => listRestorableReviewThreads(comments, now), [comments, now])
}
