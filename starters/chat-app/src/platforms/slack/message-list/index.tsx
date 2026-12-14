import { useEffect, useRef } from "react"

import { Message } from "../message"
import styles from "./styles.module.css"
import type { MessageListProps } from "./types"

/**
 * Scrolls on its own and opens at the newest message, as in a live conversation. A message taller
 * than the view opens at its top so a designer sees the start of the payload they are editing.
 */
export function MessageList({ messages, colorScheme, onAction }: MessageListProps) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const scroller = scrollerRef.current
    const newest = listRef.current?.lastElementChild
    if (!scroller || !newest) return

    const newestTop =
      newest.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    scroller.scrollTop = Math.max(
      0,
      Math.min(scroller.scrollHeight - scroller.clientHeight, newestTop - 8),
    )
  }, [messages])

  return (
    <div
      aria-label="Messages"
      className={styles.scroller}
      ref={scrollerRef}
      role="region"
      tabIndex={0}
    >
      <p className={styles.day}>
        <span>Today</span>
      </p>
      <ul className={styles.list} ref={listRef}>
        {messages.map((message) => (
          <Message
            colorScheme={colorScheme}
            key={message.id}
            message={message}
            onAction={onAction}
          />
        ))}
      </ul>
    </div>
  )
}
