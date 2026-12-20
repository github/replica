import { SparkleIcon } from "@primer/octicons-react"
import { Button } from "@primer/react"
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react"

import { copy } from "./en"
import styles from "./styles.module.css"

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
    <div className={styles.pill}>
      <Button
        ref={attachButton}
        className={styles.button}
        size="small"
        count={count}
        variant="primary"
        leadingVisual={<SparkleIcon size={14} />}
        disabled={disabled}
        aria-busy={busy}
        aria-label={copy.label(count)}
        onClick={onFix}
      >
        {copy.fix}
      </Button>
    </div>
  )
}
