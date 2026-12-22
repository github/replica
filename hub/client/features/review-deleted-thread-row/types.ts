import type {
  ReviewCommentsCopy,
  ReviewReply,
  ReviewRootComment,
} from "@utils/review-comment/types"

export interface ReviewDeletedThreadRowProps {
  root: ReviewRootComment
  /** The deleted thread's replies, shown read-only when the row is expanded. */
  replies?: ReviewReply[]
  copy: ReviewCommentsCopy
  disabled: boolean
  onRestore: (root: ReviewRootComment) => Promise<boolean>
}
