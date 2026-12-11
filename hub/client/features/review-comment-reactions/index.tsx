import { SmileyIcon } from "@primer/octicons-react"
import { ActionMenu, Button, ActionList, IconButton } from "@primer/react"
import { useRef, useState } from "react"
import type { KeyboardEvent, MouseEvent } from "react"

import type { ReviewReactionContent } from "@utils/review-comment/types"
import { REACTION_CONTENT_SCHEMA } from "@utils/review-comment/schemas"
import { reviewReactionEmoji } from "@utils/review-reaction-emoji"
import { useReviewError } from "@hooks/use-review-error"

import type { ReviewCommentReactionsProps } from "./types"
import "./styles.css"

const REACTION_OPTIONS = REACTION_CONTENT_SCHEMA.options.map((content) => ({
  content,
  emoji: reviewReactionEmoji(content),
}))
function reactionPoint(element: HTMLElement, clientX = 0, clientY = 0) {
  if (clientX !== 0 || clientY !== 0) return { x: clientX, y: clientY }
  const bounds = element.getBoundingClientRect()
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
}
export function ReviewCommentReactions({
  comment,
  mutation,
  actionsDisabled,
  controlsHidden = false,
  copy,
  failureDetail,
  onAdd,
  onRemove,
  onBurst,
}: ReviewCommentReactionsProps) {
  const [failed, setFailed] = useState(false)
  const pendingRef = useRef(false)
  const [optimistic, setOptimistic] = useState<{
    content: ReviewReactionContent
    viewerHasReacted: boolean
  } | null>(null)
  const changing =
    mutation !== null &&
    (mutation.kind === "add-reaction" || mutation.kind === "remove-reaction") &&
    mutation.commentId === comment.id
  const reactions = comment.reactions.flatMap((reaction) => {
    if (!optimistic || reaction.content !== optimistic.content) return [reaction]
    const count =
      reaction.count + Number(optimistic.viewerHasReacted) - Number(reaction.viewerHasReacted)
    return count > 0 ? [{ ...reaction, count, viewerHasReacted: optimistic.viewerHasReacted }] : []
  })
  if (
    optimistic?.viewerHasReacted &&
    !comment.reactions.some(({ content }) => content === optimistic.content)
  ) {
    reactions.push({ content: optimistic.content, count: 1, viewerHasReacted: true })
  }
  async function changeReaction(
    content: ReviewReactionContent,
    point: {
      x: number
      y: number
    },
  ) {
    if (actionsDisabled || mutation !== null || pendingRef.current) return
    const current = comment.reactions.find((reaction) => reaction.content === content)
    const removing = current?.viewerHasReacted ?? false
    pendingRef.current = true
    setFailed(false)
    setOptimistic({ content, viewerHasReacted: !removing })
    try {
      if (!removing) {
        const option = REACTION_OPTIONS.find((reaction) => reaction.content === content)
        if (option) onBurst(option.emoji, point.x, point.y)
      }
      const changed = removing ? await onRemove(content) : await onAdd(content)
      setFailed(!changed)
    } catch {
      setFailed(true)
    } finally {
      pendingRef.current = false
      setOptimistic(null)
    }
  }
  function selectReaction(
    content: ReviewReactionContent,
    event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>,
  ) {
    void changeReaction(
      content,
      reactionPoint(
        event.currentTarget,
        "clientX" in event ? event.clientX : 0,
        "clientY" in event ? event.clientY : 0,
      ),
    )
  }
  const menu = (
    <ActionMenu>
      <ActionMenu.Anchor>
        <IconButton
          className="review-comment-reactions__menu-trigger"
          aria-label={copy.addReactionLabel}
          description={copy.addReactionLabel}
          unsafeDisableTooltip={actionsDisabled}
          title={actionsDisabled ? copy.addReactionLabel : undefined}
          aria-busy={changing || optimistic !== null}
          icon={SmileyIcon}
          variant="invisible"
          disabled={actionsDisabled}
          size="small"
        />
      </ActionMenu.Anchor>
      <ActionMenu.Overlay aria-label={copy.addReactionLabel} align="end">
        <ActionList>
          {REACTION_OPTIONS.map((option) => (
            <ActionList.Item
              key={option.content}
              onSelect={(event) => selectReaction(option.content, event)}
            >
              <ActionList.LeadingVisual>
                {<span className="review-comment-reactions__picker-emoji">{option.emoji}</span>}
              </ActionList.LeadingVisual>
              {copy.reactionLabels[option.content]}
            </ActionList.Item>
          ))}
        </ActionList>
      </ActionMenu.Overlay>
    </ActionMenu>
  )
  const errorLabel = [copy.reactionErrorLabel, failureDetail].filter(Boolean).join(" ")
  const showError = useReviewError(failed && errorLabel)
  if (controlsHidden && !failed) return null
  return (
    <div className="review-comment-reactions__layout">
      {controlsHidden ? null : (
        <div className="review-comment-reactions">
          {reactions.map((reaction) => {
            const option = REACTION_OPTIONS.find(({ content }) => content === reaction.content)
            if (!option) return null
            const labelTemplate =
              reaction.count === 1 ? copy.reactionCountOneLabel : copy.reactionCountOtherLabel
            const label = labelTemplate
              .replace("%{reaction}", copy.reactionLabels[reaction.content])
              .replace("%{count}", reaction.count.toString())
            return (
              <Button
                key={reaction.content}
                size="small"
                count={reaction.count}
                aria-label={label}
                title={label}
                aria-pressed={reaction.viewerHasReacted}
                disabled={actionsDisabled}
                aria-busy={
                  optimistic?.content === reaction.content ||
                  (changing && "content" in mutation && mutation.content === reaction.content)
                }
                onClick={(event: MouseEvent<HTMLButtonElement>) =>
                  selectReaction(reaction.content, event)
                }
              >
                <span aria-hidden="true">{option.emoji}</span>
              </Button>
            )
          })}

          {menu}
        </div>
      )}

      {showError ? (
        <span role="alert" className="review-comment-reactions__error">
          {errorLabel}
        </span>
      ) : null}
    </div>
  )
}
