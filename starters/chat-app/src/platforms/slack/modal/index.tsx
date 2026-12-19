import { useEffect, useId, useRef } from "react"
import type { KeyboardEvent } from "react"

import { BlockKit, BlockList } from "../block-kit"
import { CloseIcon } from "../icons"
import styles from "./styles.module.css"
import type { ModalProps } from "./types"

const focusable =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The `text` of a Block Kit plain_text object such as a modal's `title`, `submit` or `close`. */
function plainText(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { text } = value as { text?: unknown }
  return typeof text === "string" ? text : undefined
}

export function Modal({ view, colorScheme, onAction, onClose }: ModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pressStartedInside = useRef(false)

  const title = plainText(view.title) ?? "Untitled modal"
  const submit = plainText(view.submit)
  const close = plainText(view.close)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const first = bodyRef.current?.querySelector<HTMLElement>(focusable)
    ;(first ?? dialogRef.current)?.focus()
    return () => opener?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return
      // An open menu, calendar or confirm dialog closes first and keeps the modal. Read before the
      // capture phase ends, because Block Kit has closed it by the time the event bubbles up.
      if (
        document.querySelector(
          '[aria-haspopup][aria-expanded="true"], [role="combobox"][aria-expanded="true"], [role="alertdialog"], .sbk-datepicker__popup',
        )
      ) {
        return
      }
      onClose()
    }

    document.addEventListener("keydown", onKeyDown, true)
    return () => document.removeEventListener("keydown", onKeyDown, true)
  }, [onClose])

  function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
    const dialog = dialogRef.current
    if (event.key !== "Tab" || !dialog) return
    // Menus render outside the dialog but still bubble their events through it.
    if (!(event.target instanceof Node) || !dialog.contains(event.target)) return

    const items = Array.from(dialog.querySelectorAll<HTMLElement>(focusable))
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) {
      event.preventDefault()
      return
    }

    if (event.shiftKey && (event.target === first || event.target === dialog)) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className={styles.backdrop}
      onClick={(event) => {
        // A drag that starts in the dialog and ends outside it also clicks the backdrop.
        const startedInside = pressStartedInside.current
        pressStartedInside.current = false
        if (event.target === event.currentTarget && !startedInside) onClose()
      }}
    >
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={styles.dialog}
        onKeyDown={keepFocusInside}
        onMouseDown={() => {
          pressStartedInside.current = true
        }}
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className={styles.header}>
          <h2 className={styles.title} id={titleId}>
            {title}
          </h2>
          <button aria-label="Close" className={styles.closeButton} onClick={onClose} type="button">
            <CloseIcon size={20} />
          </button>
        </div>
        <div className={styles.body} ref={bodyRef}>
          <BlockKit colorScheme={colorScheme} onAction={onAction} surface="modal">
            <BlockList blocks={view.blocks} />
          </BlockKit>
        </div>
        {(close || submit) && (
          <div className={styles.footer}>
            {close && (
              <button className={styles.button} onClick={onClose} type="button">
                {close}
              </button>
            )}
            {submit && (
              <button
                className={`${styles.button} ${styles.primary}`}
                onClick={() => onAction("submit")}
                type="button"
              >
                {submit}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
