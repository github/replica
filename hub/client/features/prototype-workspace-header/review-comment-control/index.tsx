import { ChatIcon, CommentIcon, EyeIcon, XIcon } from "@primer/octicons-react"
import { ActionMenu, ActionList, IconButton } from "@primer/react"
import { KeybindingHint } from "@primer/react/experimental"
import { useId } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { HubVisuallyHidden } from "@components/hub-visually-hidden"
import { ShortcutTooltip } from "@components/shortcut-tooltip"

import type { ReviewCommentControlProps } from "./types"

/** Starts or cancels selecting a target for a review comment. */
export function ReviewCommentControl({
  bridgeReady,
  canCreateComment = true,
  copy,
  selectionBlocked,
  selecting,
  shortcuts = true,
  visibilityAction,
  onCancelSelection,
  onStartSelection,
}: ReviewCommentControlProps) {
  const descriptionId = useId()
  const commentLabelId = useId()
  const unavailable = !bridgeReady || selectionBlocked || (!canCreateComment && !visibilityAction)
  const actionDescription = !bridgeReady
    ? copy.bridgeUnavailableLabel
    : selectionBlocked
      ? copy.selectionBlockedLabel
      : copy.commentMenuLabel
  if (selecting) {
    return (
      <ShortcutTooltip
        text={copy.cancelSelectionLabel}
        shortcut={shortcuts ? "C" : undefined}
        type="description"
      >
        <HubIconButton
          icon={XIcon}
          aria-label={copy.cancelSelectionLabel}
          aria-keyshortcuts={shortcuts ? "C" : undefined}
          aria-pressed
          size="small"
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
          aria-label={copy.commentMenuLabel}
          aria-describedby={unavailable ? descriptionId : undefined}
          description={actionDescription}
          keybindingHint={shortcuts ? "C" : undefined}
          unsafeDisableTooltip={unavailable}
          aria-keyshortcuts={shortcuts ? "C" : undefined}
          icon={ChatIcon}
          variant="default"
          disabled={unavailable}
          size="small"
        />
      </ActionMenu.Anchor>
      <ActionMenu.Overlay aria-label={copy.commentMenuLabel} align="start">
        <ActionList>
          <ActionList.Item
            aria-labelledby={commentLabelId}
            aria-keyshortcuts={shortcuts ? "C" : undefined}
            disabled={!canCreateComment}
            onSelect={onStartSelection}
          >
            <ActionList.LeadingVisual>{<CommentIcon size={16} />}</ActionList.LeadingVisual>
            <span id={commentLabelId}>{copy.commentMenuLabel}</span>
            {shortcuts ? (
              <ActionList.TrailingVisual>
                <KeybindingHint keys="C" />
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
        <HubVisuallyHidden id={descriptionId}>{actionDescription}</HubVisuallyHidden>
      </div>
    )
  }
  return menu
}
