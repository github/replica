import { GrabberIcon, XIcon } from "@primer/octicons-react"
import { Heading } from "@primer/react-brand"
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react"
import type { KeyboardEvent, PointerEvent } from "react"

import { HubIconButton } from "@components/hub-icon-button"
import { useReviewCardPosition } from "@hooks/use-review-card-position"
import type { ReviewCardPosition } from "@hooks/use-review-card-position/types"

import {
  NOTE_COMPOSER_KEYBOARD_STEP,
  NOTE_COMPOSER_LARGE_KEYBOARD_STEP,
  NOTE_COMPOSER_MARGIN,
} from "./constants"
import type { NoteComposerProps } from "./types"

import "./styles.css"

/** Opens a new note's form beside its picked target and lets the user move it out of the way. */
export function NoteComposer({
  anchorPoint,
  title,
  closeLabel,
  moveLabel,
  closeDisabled = false,
  onClose,
  returnFocusRef,
  children,
}: NoteComposerProps) {
  const titleId = useId()
  const { cardRef, position } = useReviewCardPosition({
    anchorPoint,
    layoutKey: "",
    preserveVerticalSide: true,
  })
  const [moved, setMoved] = useState<ReviewCardPosition | null>(null)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{
    pointerId: number
    x: number
    y: number
    origin: ReviewCardPosition
    handle: HTMLButtonElement
  } | null>(null)
  const current = moved ?? position

  const constrain = useCallback(
    (next: ReviewCardPosition) => {
      const card = cardRef.current
      const container = card?.parentElement
      if (!card || !container) return next

      const maxLeft = container.clientWidth - card.offsetWidth - NOTE_COMPOSER_MARGIN
      const maxTop = container.clientHeight - card.offsetHeight - NOTE_COMPOSER_MARGIN
      return {
        left: Math.max(NOTE_COMPOSER_MARGIN, Math.min(next.left, maxLeft)),
        top: Math.max(NOTE_COMPOSER_MARGIN, Math.min(next.top, maxTop)),
      }
    },
    [cardRef],
  )

  useLayoutEffect(() => {
    const container = cardRef.current?.parentElement
    if (!moved || !container || typeof ResizeObserver !== "function") return

    const observer = new ResizeObserver(() =>
      setMoved((previous) => {
        if (!previous) return previous
        const next = constrain(previous)
        return next.left === previous.left && next.top === previous.top ? previous : next
      }),
    )
    observer.observe(container)
    if (cardRef.current) observer.observe(cardRef.current)
    return () => observer.disconnect()
  }, [cardRef, constrain, moved])

  useLayoutEffect(() => {
    const returnFocus =
      returnFocusRef?.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- The caller can replace a deleted opener with a live fallback.
      const target = returnFocusRef?.current ?? returnFocus
      target?.focus()
    }
  }, [returnFocusRef])

  function requestClose() {
    if (!closeDisabled) onClose()
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return

    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      origin: current,
      handle: event.currentTarget,
    }
    setDragging(true)
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return

    setMoved(
      constrain({
        left: active.origin.left + event.clientX - active.x,
        top: active.origin.top + event.clientY - active.y,
      }),
    )
  }

  function finishDrag(cancel = false) {
    const active = drag.current
    if (!active) return

    drag.current = null
    if (cancel) setMoved(active.origin)
    if (active.handle.hasPointerCapture(active.pointerId))
      active.handle.releasePointerCapture(active.pointerId)
    setDragging(false)
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && drag.current) {
      event.preventDefault()
      event.stopPropagation()
      finishDrag(true)
      return
    }
    if (drag.current) return

    const step = event.shiftKey ? NOTE_COMPOSER_LARGE_KEYBOARD_STEP : NOTE_COMPOSER_KEYBOARD_STEP
    const offset = {
      ArrowLeft: { left: -step, top: 0 },
      ArrowRight: { left: step, top: 0 },
      ArrowUp: { left: 0, top: -step },
      ArrowDown: { left: 0, top: step },
    }[event.key]
    if (!offset) return

    event.preventDefault()
    event.stopPropagation()
    setMoved(constrain({ left: current.left + offset.left, top: current.top + offset.top }))
  }

  return (
    <div className="note-composer-shell">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        className="note-composer-backdrop"
        onClick={requestClose}
      />

      <section
        ref={cardRef}
        role="dialog"
        aria-labelledby={titleId}
        className="note-composer"
        data-dragging={dragging || undefined}
        style={{ left: current.left, top: current.top }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing)
            return

          event.preventDefault()
          requestClose()
        }}
      >
        <header className="note-composer__header">
          <HubIconButton
            icon={GrabberIcon}
            variant="invisible"
            size="small"
            className="note-composer__move"
            aria-label={moveLabel}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
            title={moveLabel}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={(event) => {
              if (drag.current?.pointerId === event.pointerId) finishDrag()
            }}
            onPointerCancel={(event) => {
              if (drag.current?.pointerId === event.pointerId) finishDrag(true)
            }}
            onLostPointerCapture={(event) => {
              if (drag.current?.pointerId === event.pointerId) finishDrag()
            }}
            onKeyDown={moveWithKeyboard}
          />

          <Heading as="h2" size="6" id={titleId}>
            {title}
          </Heading>

          <HubIconButton
            icon={XIcon}
            variant="invisible"
            size="small"
            aria-label={closeLabel}
            description={closeLabel}
            disabled={closeDisabled}
            onClick={requestClose}
          />
        </header>

        {children}
      </section>
    </div>
  )
}
