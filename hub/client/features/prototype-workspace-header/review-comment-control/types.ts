import type { ReviewCommentsCopy } from "@utils/review-comment/types"

export interface ReviewCommentControlProps {
  bridgeReady: boolean
  /** Allows starting a new comment; defaults to true. */
  canCreateComment?: boolean
  copy: ReviewCommentsCopy
  menuLabel?: string
  selectionBlocked: boolean
  selecting: boolean
  /** Advertises C only where the host handles it. */
  shortcuts?: boolean
  /** Adds a menu item for comment visibility. */
  visibilityAction?: {
    label: string
    onToggle: () => void
  }
  onCancelSelection: () => void
  onStartSelection: () => void
}
