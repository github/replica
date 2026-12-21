import { ChatIcon, CommentIcon, EyeIcon, XIcon } from "@primer/octicons-react"
import { ActionMenu, ActionList, IconButton, VisuallyHidden } from "@primer/react"
import { KeybindingHint } from "@primer/react/experimental"
import { useId } from "react"

import { ShortcutTooltip } from "@components/shortcut-tooltip"

import type { ReviewCommentControlProps } from "./types"

/** Starts or cancels selecting a target for a review comment. */
export function ReviewCommentControl({
  bridgeReady,
  canCreateComment = true,
  copy,
  menuLabel = copy.commentMenuLabel,
  selectionBlocked,
  selecting,
  shortcuts = true,
  size = "small",
  visibilityAction,
  onCancelSelection,
  onStartSelection,
}: ReviewCommentControlProps) {
  const descriptionId = useId()
  const commentLabelId = useId()
  const canStartSelection = bridgeReady && canCreateComment
  const unavailable = selectionBlocked || (!canStartSelection && !visibilityAction)
  const commentShortcut = shortcuts && bridgeReady ? "C" : undefined
  const triggerShortcut = menuLabel === copy.commentMenuLabel ? commentShortcut : undefined
  const actionDescription = selectionBlocked
    ? copy.selectionBlockedLabel
    : unavailable && !bridgeReady
      ? copy.bridgeUnavailableLabel
      : menuLabel

  if (selecting) {
    return (
      <ShortcutTooltip
        text={copy.cancelSelectionLabel}
        shortcut={shortcuts ? "C" : undefined}
        type="description"
      >
        <IconButton
          icon={XIcon}
          aria-label={copy.cancelSelectionLabel}
          aria-keyshortcuts={shortcuts ? "C" : undefined}
          aria-pressed
          size={size}
          variant="default"
          className="review-comment-control__trigger"
          onClick={onCancelSelection}
        />
      </ShortcutTooltip>
    )
  }
  const menu = (
    <ActionMenu>
      <ActionMenu.Anchor>
        <IconButton
          className="review-comment-control__trigger"
          aria-label={menuLabel}
          aria-describedby={unavailable ? descriptionId : undefined}
          description={actionDescription}
          keybindingHint={triggerShortcut}
          unsafeDisableTooltip={unavailable}
          aria-keyshortcuts={triggerShortcut}
          icon={ChatIcon}
          variant="default"
          disabled={unavailable}
          size={size}
        />
      </ActionMenu.Anchor>
      <ActionMenu.Overlay aria-label={menuLabel} align="start">
        <ActionList>
          <ActionList.Item
            aria-labelledby={commentLabelId}
            aria-keyshortcuts={commentShortcut}
            disabled={!canStartSelection}
            onSelect={onStartSelection}
          >
            <ActionList.LeadingVisual>{<CommentIcon size={16} />}</ActionList.LeadingVisual>
            <span id={commentLabelId}>{copy.commentMenuLabel}</span>
            {commentShortcut ? (
              <ActionList.TrailingVisual>
                <KeybindingHint keys={commentShortcut} />
              </ActionList.TrailingVisual>
            ) : null}
          </ActionList.Item>
          {visibilityAction ? (
            <ActionList.Item onSelect={visibilityAction.onToggle}>
              <ActionList.LeadingVisual>{<EyeIcon size={16} />}</ActionList.LeadingVisual>
              {visibilityAction.label}
            </ActionList.Item>
          ) : null}
        </ActionList>
      </ActionMenu.Overlay>
    </ActionMenu>
  )
  if (unavailable) {
    return (
      <div title={actionDescription}>
        {menu}
        <VisuallyHidden id={descriptionId}>{actionDescription}</VisuallyHidden>
      </div>
    )
  }
  return menu
}
