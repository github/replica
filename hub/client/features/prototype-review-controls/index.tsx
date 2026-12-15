import { Button, ButtonGroup, CounterLabel } from "@primer/react"

import { ShortcutTooltip } from "@components/shortcut-tooltip"
import { ReviewCommentControl } from "@features/prototype-workspace-header/review-comment-control"

import type { PrototypeReviewControlsProps } from "./types"

import "../prototype-workspace-header-layout/styles.css"
import "./styles.css"

export function PrototypeReviewControls({
  noBuild = false,
  ...reviewControls
}: PrototypeReviewControlsProps) {
  return (
    <ButtonGroup
      className="review-shell__comment-actions"
      role="group"
      aria-label={reviewControls.copy.heading}
    >
      <ReviewCommentControl {...reviewControls} size="medium" />

      <ShortcutTooltip
        text={
          reviewControls.sidebarToggleBlocked
            ? reviewControls.copy.selectionBlockedLabel
            : `${reviewControls.copy.heading} (${reviewControls.copy.sidebarShortcutLabel})`
        }
        type="description"
      >
        <Button
          className="review-shell__comments-toggle"
          variant="default"
          size="medium"
          aria-label={`${reviewControls.copy.heading}, ${reviewControls.commentCount}${reviewControls.hasUnreadComments ? `, ${reviewControls.copy.unreadLabel}` : ""}`}
          aria-expanded={reviewControls.sidebarOpen}
          aria-keyshortcuts="Shift+C"
          disabled={noBuild || reviewControls.sidebarToggleBlocked}
          onClick={reviewControls.onToggleSidebar}
        >
          <CounterLabel className="hub-counter">{reviewControls.commentCount}</CounterLabel>
          {reviewControls.hasUnreadComments ? (
            <span className="review-shell__unread-badge" aria-hidden="true" />
          ) : null}
        </Button>
      </ShortcutTooltip>
    </ButtonGroup>
  )
}
