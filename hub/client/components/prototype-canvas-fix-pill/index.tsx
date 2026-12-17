import { SparkleIcon } from "@primer/octicons-react"
import { Button } from "@primer/react-brand"
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react"

import { HubCounter } from "@components/hub-counter"
import { copy } from "./en"

import "./styles.css"

export function PrototypeCanvasFixPill({
  count,
  disabled,
  busy = false,
  returnFocusRef,
  onFix,
}: {
  count: number
  disabled?: boolean
  busy?: boolean
  returnFocusRef?: RefObject<HTMLButtonElement | null>
  onFix: () => void
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const removedFocus = useRef<HTMLButtonElement | null>(null)
  const attachButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button && document.activeElement === buttonRef.current)
      removedFocus.current = buttonRef.current
    buttonRef.current = button
  }, [])
  useLayoutEffect(() => {
    const removed = removedFocus.current
    removedFocus.current = null
    if (!count && removed && !removed.isConnected && document.activeElement === document.body)
      returnFocusRef?.current?.focus()
  }, [count, returnFocusRef])

  if (!count) return null

  return (
    <div className="canvas-fix-pill">
      <Button
        ref={attachButton}
        size="small"
        variant="primary"
        leadingVisual={<SparkleIcon size={16} />}
        disabled={disabled}
        aria-busy={busy}
        aria-label={copy.label(count)}
        onClick={onFix}
      >
        {copy.fix}
        <span key={count} className="canvas-fix-pill__count">
          <HubCounter aria-hidden="true">{count}</HubCounter>
        </span>
      </Button>
    </div>
  )
}
