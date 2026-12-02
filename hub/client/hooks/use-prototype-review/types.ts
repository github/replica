import type { RefObject } from "react"
import type { ReviewCommentsTransport } from "@hooks/use-review-comments/use-review-comments-client/types"
import type { ReviewCommentFilters } from "@utils/review-comment/types"

export interface PrototypeReviewOptions {
  authenticityToken: string
  iframeRef: RefObject<HTMLIFrameElement | null>
  previewTheme: "light" | "dark"
  prototypeId: string
  repositoryId: string
  reviewCommentsPath: string
  viewerLogin: string
  transport?: ReviewCommentsTransport
  reviewReadOnly?: boolean
  /** Set when the page shows an Options panel for the selected Build. */
  optionsShortcut?: boolean
  filters?: ReviewCommentFilters
  onFiltersChange?: (filters: ReviewCommentFilters) => void
  selectedThreadId?: number | null
  onSelectedThreadChange?: (id: number | null) => void
  selectedBuild?: {
    number: number
    previewUrl: string
  }
}
