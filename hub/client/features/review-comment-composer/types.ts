import type { AnchorPoint } from "@utils/review-anchor/types"
import type { ReviewCommentsCopy } from "@utils/review-comment/types"

export interface ReviewCommentComposerProps {
  /** Places the composer beside the commented target. */
  anchorPoint: AnchorPoint
  bodyMaximumBytes: number
  copy: ReviewCommentsCopy
  creating: boolean
  submitError?: string
  /** Explains where the comment is saved when it isn't shared yet. */
  notice?: string
  onSubmit: (body: string) => Promise<boolean>
  onDiscard: () => void
}
