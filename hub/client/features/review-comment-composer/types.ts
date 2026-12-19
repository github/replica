import type { AnchorPoint } from "@utils/review-anchor/types"
import type { ReviewCommentsCopy } from "@utils/review-comment/types"
import type { RefObject } from "react"

export interface ReviewCommentComposerProps {
  /** Places the composer beside the commented target. */
  anchorPoint: AnchorPoint
  bodyMaximumBytes: number
  copy: ReviewCommentsCopy
  creating: boolean
  submitError?: string
  unavailableReason?: string
  /** Explains where the comment is saved when it isn't shared yet. */
  notice?: string
  returnFocusRef?: RefObject<HTMLElement | null>
  onDraftChange?: (hasDraft: boolean) => void
  pendingNavigation?: {
    onKeep: () => void
    onDiscard: () => void
  }
  onSubmit: (body: string) => Promise<boolean>
  onDiscard: () => void
}
