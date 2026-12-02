import type { ReviewCommentsCopy } from "@utils/review-comment/types"

export interface ReviewCommentControlProps {
  bridgeReady: boolean
  copy: ReviewCommentsCopy
  selectionBlocked: boolean
  selecting: boolean
  /** Advertises C only where the host handles it. */
  shortcuts?: boolean
  onCancelSelection: () => void
  onStartSelection: () => void
}
