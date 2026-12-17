import { ChatIcon, CommentIcon, EyeIcon, XIcon } from "@primer/octicons-react"
import { ActionMenu } from "@primer/react-brand"
import { useId } from "react"
import { HubIconButton } from "@components/hub-icon-button"
import { HubVisuallyHidden } from "@components/hub-visually-hidden"
import { ShortcutTooltip } from "@components/shortcut-tooltip"

import type { ReviewCommentControlProps } from "./types"

import "./styles.css"

function MenuLabel({ children, shortcut }: { children: string; shortcut?: string[] }) {
  return (
    <span className="review-comment-control__menu-label">
      {children}
      {shortcut ? (
        <span aria-hidden="true" className="review-comment-control__shortcut">
          {shortcut.map((key) => (
            <kbd key={key} className="review-comment-control__key">
              {key}
            </kbd>
          ))}
        </span>
      ) : null}
    </span>
  )
}

/** Starts or cancels selecting a target for a review comment. */
export function ReviewCommentControl({
  bridgeReady,
  canCreateComment = true,
  copy,
  menuLabel = copy.commentMenuLabel,
  selectionBlocked,
  selecting,
  shortcuts = true,
  visibilityAction,
  onCancelSelection,
  onStartSelection,
}: ReviewCommentControlProps) {
  const descriptionId = useId()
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
    <ActionMenu selectionVariant="none" size="small" menuAlignment="start" disabled={unavailable}>
      <ActionMenu.Button
        className="review-comment-control__trigger"
        variant="secondary"
        aria-label={menuLabel}
        aria-describedby={descriptionId}
        aria-keyshortcuts={triggerShortcut}
        leadingVisual={<ChatIcon size={16} />}
        onClick={(event) => {
          const button = event.currentTarget
          const scrollport = button
            .closest(".repository-workspace__content")
            ?.getBoundingClientRect()
          const bottom = Math.min(window.innerHeight, scrollport?.bottom ?? window.innerHeight)
          const height = Math.max(0, bottom - button.getBoundingClientRect().bottom - 8)
          button
            .closest<HTMLElement>('[data-testid="ActionMenu"]')
            ?.style.setProperty("--review-comment-control-menu-height", `${height}px`)
        }}
      >
        {""}
      </ActionMenu.Button>
      <ActionMenu.Overlay aria-label={menuLabel}>
        <ActionMenu.Item
          className="review-comment-control__menu-item"
          value="comment"
          leadingVisual={<CommentIcon size={16} />}
          aria-keyshortcuts={commentShortcut}
          disabled={!canStartSelection}
          onClick={onStartSelection}
          onKeyDown={(event) => {
            if (canStartSelection && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault()
              onStartSelection()
            }
          }}
        >
          <MenuLabel shortcut={commentShortcut ? [commentShortcut] : undefined}>
            {copy.commentMenuLabel}
          </MenuLabel>
        </ActionMenu.Item>
        {visibilityAction ? (
          <ActionMenu.Item
            className="review-comment-control__menu-item"
            value="visibility"
            leadingVisual={<EyeIcon size={16} />}
            onClick={visibilityAction.onToggle}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault()
                visibilityAction.onToggle()
              }
            }}
          >
            {visibilityAction.label}
          </ActionMenu.Item>
        ) : null}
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

  return (
    <ShortcutTooltip
      id={descriptionId}
      text={actionDescription}
      shortcut={triggerShortcut}
      type="description"
    >
      <div>{menu}</div>
    </ShortcutTooltip>
  )
}
