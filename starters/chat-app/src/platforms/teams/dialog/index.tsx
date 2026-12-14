import { useEffect, useId, useRef } from "react"
import type { KeyboardEvent } from "react"

import { AdaptiveCardView } from "../adaptive-card"
import { Icon } from "../icons"
import styles from "./styles.module.css"
import type { DialogProps } from "./types"

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])'

function focusableIn(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (element) => element.checkVisibility?.() !== false,
  )
}

/** A Teams task module: a modal frame around an Adaptive Card. */
export function Dialog({ dialog, colorScheme, onAction, onClose }: DialogProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    const previous = document.activeElement
    const [first] = bodyRef.current ? focusableIn(bodyRef.current) : []
    ;(first ?? closeRef.current)?.focus()

    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return
      event.preventDefault()
      onCloseRef.current()
    }

    document.addEventListener("keydown", closeOnEscape)
    return () => {
      document.removeEventListener("keydown", closeOnEscape)
      if (previous instanceof HTMLElement) previous.focus()
    }
  }, [])

  function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || !dialogRef.current) return
    const focusable = focusableIn(dialogRef.current)
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div className={styles.scrim}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-width={dialog.width ?? "medium"}
        onKeyDown={keepFocusInside}
      >
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>
            {dialog.title}
          </h2>
          <button
            ref={closeRef}
            type="button"
            className={styles.close}
            aria-label="Close"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </header>
        <div ref={bodyRef} className={styles.body}>
          <AdaptiveCardView
            payload={dialog.card}
            colorScheme={colorScheme}
            appearance="dialog"
            onAction={onAction}
          />
        </div>
      </div>
    </div>
  )
}
