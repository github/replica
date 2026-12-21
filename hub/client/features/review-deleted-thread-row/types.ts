import type { ReviewCommentsCopy, ReviewRootComment } from "@utils/review-comment/types"

export interface ReviewDeletedThreadRowProps {
  root: ReviewRootComment
  copy: ReviewCommentsCopy
  disabled: boolean
  onRestore: (root: ReviewRootComment) => Promise<boolean>
}
