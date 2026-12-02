import type { RefObject } from "react"

import type {
  AnchorReference,
  AnchorResolution,
  ReviewAnchor,
  ReviewRoute,
} from "@utils/review-anchor/types"

export type ReviewSelectionFailure = "element-unavailable" | "area-too-small" | "area-unavailable"

export interface PreviewBridgeOptions {
  iframeRef: RefObject<HTMLIFrameElement | null>
  previewUrl?: string
  previewTheme: "light" | "dark"
  anchors: AnchorReference[]
  reviewEnabled?: boolean
  onSelectionStart?: () => void
  onToggleSidebar?: () => void
  selectionBlocked?: boolean
  sidebarToggleBlocked?: boolean
  /** Lets the preview forward O only when the host shows an Options panel. */
  optionsShortcut?: boolean
}

export interface PreviewBridgeState {
  ready: boolean
  route: ReviewRoute | null
  previewMount?: string | null
  selecting: boolean
  selectedAnchor: ReviewAnchor | null
  selectionFailure: ReviewSelectionFailure | null
  resolutions: Map<number, AnchorResolution>
  handleFrameLoad: () => void
  startSelection: () => void
  cancelSelection: () => void
  clearSelection: () => void
  focusAnchor: (commentId: number) => void
  /** Opens a page of the same Build in the frame; returns false for any other route. */
  navigateTo: (route: ReviewRoute) => boolean
}
