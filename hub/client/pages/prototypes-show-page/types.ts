import type { RefObject } from "react"
import type { MentionSource } from "@hooks/use-mention-source/context"

import type { CopilotAppContinuationCopy } from "@components/copilot-app-continuation/types"
import type { PrototypeWorkspaceData } from "@features/prototype-workspace"
import type { ReviewCommentComposerProps } from "@features/review-comment-composer/types"
import type { PreviewBridgeState } from "@hooks/use-preview-bridge/types"
import type { usePrototypeReview } from "@hooks/use-prototype-review"
import type { ReviewCommentsCopy } from "@utils/review-comment/types"

export interface PrototypesShowPageData extends PrototypeWorkspaceData {
  buildPinned: boolean
  privatePreviewUrl?: string
  /** Hub launch shell that plays the selected private Build inline. */
  inlinePreviewUrl?: string
  privatePreviewBuildId?: string
  privatePreviewLinkLabel: string
  copyPrivatePreviewLinkLabel: string
  copiedPrivatePreviewLinkLabel: string
  openPrivatePreviewInNewTabLabel: string
  privateReviewLink?: string | null
  desktopScreenshotUrl?: string
  narrowScreenshotUrl?: string
  desktopDarkScreenshotUrl?: string
  narrowDarkScreenshotUrl?: string
  mentionCandidatesPath?: string
  mentionCopy?: MentionSource["copy"]
  initialCommentId?: number
  initialNotificationId?: number
  notificationErrorLabel?: string
  controlsIdentity?: string
  prototypeName: string
  prototypeDescription: string | null
  alert?: string | null
  detailsEditPath?: string
  editDetailsLabel?: string
  deletePrototype?: {
    label: string
    heading: string
    branch: string
    consequences: string[]
    confirmLabel: string
    pendingLabel: string
    cancelLabel: string
  }
  editDetailsHeading?: string
  nameLabel?: string
  startPage?: string | null
  startPageLabel?: string
  startPageHint?: string
  saveDetailsLabel?: string
  cancelEditLabel?: string
  descriptionLabel: string
  noDescriptionLabel: string
  prototypeInfoLabel: string
  dismissInfoLabel: string
  closeInfoLabel: string
  branchFromHereLabel: string
  forkLabel: string
  branchFromLabel: string
  branchPlaceholder: string
  branchSubmitLabel: string
  branchSubmissionMode: "copilot" | "disabled"
  branchInitialRoute?: string
  branchInstructions: string
  branchPageInstructions: string
  branchContinuation: CopilotAppContinuationCopy
  emptyHeading: string
  emptyLabel: string
  previewUrlLabel: string
  copyPreviewUrlLabel: string
  copiedPreviewUrlLabel: string
  copyPreviewUrlErrorLabel: string
  openInNewTabLabel: string
  minimizeHubLabel: string
  maximizeHubLabel: string
  dragControlsLabel: string
  minimizedPreview: boolean
  pageTitle: string
  prototypeId: string
  repositoryId: string
  repositoryName: string
  reviewCommentsPath: string
  reviewReadOnly?: boolean
  reviewComments: {
    bodyMaximumBytes: number
    copy: ReviewCommentsCopy
    supportsReactions?: boolean
    supportsReadState?: boolean
  }
  selectedBuild?: NonNullable<PrototypeWorkspaceData["selectedBuild"]> & {
    frameTitle: string
    previewUrl: string
  }
  agentReportedUse?: {
    buildNumber: number
    copy: {
      heading: string
      caption: string
      noScreenshotsLabel: string
    }
    learnings: Array<{
      id: string
      label: string
      beforeScreenshotUrl?: string
      afterScreenshotUrl?: string
    }>
  }
}

export interface PrototypeDetailsInput {
  name: string
  description: string | null
  /** Omitted when unchanged, so saving other details does not claim the start page. */
  startPage?: string
}

export interface PrototypeDetailsControls {
  onSaveDetails?: (details: PrototypeDetailsInput) => void
  savingDetails?: boolean
  detailsError?: string | null
  detailsSaved?: boolean
  onDeletePrototype?: () => void
  deletingPrototype?: boolean
  deletePrototypeError?: string | null
}

export interface PrototypesShowPageProps extends PrototypeDetailsControls {
  data: PrototypesShowPageData
  iframeRef: RefObject<HTMLIFrameElement | null>
  previewTheme: "light" | "dark"
  review: ReturnType<typeof usePrototypeReview>
  previewBridge?: never
  reviewUnavailableLabel?: never
  initialComposerExpanded?: boolean
  onCommentDraftChange?: ReviewCommentComposerProps["onDraftChange"]
  pendingCommentNavigation?: ReviewCommentComposerProps["pendingNavigation"]
  onNotificationMessageOpened?: (commentId: number) => void
  onOpenApp?: (url: string) => void
  authorizeHandoff?: () => Promise<boolean | "copy">
  viewerUrl?: string
  monitorPreview?: boolean
  minimized?: boolean
  initialMinimized?: boolean
  onMinimizedChange?: (minimized: boolean) => void
}

export interface PrototypePreviewOnlyPageProps extends Omit<
  PrototypesShowPageProps,
  "review" | "previewBridge" | "reviewUnavailableLabel"
> {
  review?: never
  previewBridge: PreviewBridgeState
  reviewUnavailableLabel: string
}
