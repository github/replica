import type { ReviewCommentsCopy } from "@utils/review-comment/types"

export interface ReviewCommentComposerProps {
  bodyMaximumBytes: number
  copy: ReviewCommentsCopy
  creating: boolean
  submitError?: string
  /** Explains where the comment is saved when it isn't shared yet. */
  notice?: string
  onSubmit: (body: string) => Promise<boolean>
  onDiscard: () => void
}
