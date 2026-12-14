import { AdaptiveCardView } from "../adaptive-card"
import { Avatar } from "../avatar"
import { Icon } from "../icons"
import { parseMessageText } from "./format-text"
import styles from "./styles.module.css"
import type { MessageProps } from "./types"

function MessageText({ text }: { text: string }) {
  return (
    <p className={styles.text}>
      {parseMessageText(text).map((segment, index) => {
        if (segment.kind === "bold") return <strong key={index}>{segment.value}</strong>
        if (segment.kind === "code") return <code key={index}>{segment.value}</code>
        if (segment.kind === "mention") {
          return (
            <span key={index} className={styles.mention}>
              {segment.value}
            </span>
          )
        }
        return segment.value
      })}
    </p>
  )
}

/** One message: avatar, author, optional App tag, time, text and an Adaptive Card. */
export function Message({ message, conversationKind, colorScheme, onAction }: MessageProps) {
  const { author, card, ephemeral, text, time } = message
  const isApp = author.kind === "app"

  return (
    <li className={styles.message}>
      <Avatar name={author.name} color={author.color} shape={isApp ? "square" : "circle"} />
      <div
        className={styles.bubble}
        data-kind={conversationKind}
        data-private={ephemeral ? "" : undefined}
      >
        <div className={styles.meta}>
          <span className={styles.author}>{author.name}</span>
          {isApp && <span className={styles.tag}>App</span>}
          <span className={styles.time}>{time}</span>
        </div>
        {ephemeral && (
          <p className={styles.private}>
            <Icon name="eyeOff" size={16} />
            Only visible to you
          </p>
        )}
        {text && <MessageText text={text} />}
        {card && <AdaptiveCardView payload={card} colorScheme={colorScheme} onAction={onAction} />}
      </div>
    </li>
  )
}
