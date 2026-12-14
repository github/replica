import { Avatar } from "../avatar"
import { HashIcon } from "../icons"
import styles from "./styles.module.css"
import type { ConversationHeaderProps } from "./types"

export function ConversationHeader({ conversation }: ConversationHeaderProps) {
  return (
    <header className={styles.header}>
      <h2 className={styles.name}>
        {conversation.kind === "channel" ? (
          <HashIcon size={18} />
        ) : (
          <Avatar name={conversation.name} size={24} />
        )}
        {conversation.name}
      </h2>
      {conversation.topic && <p className={styles.topic}>{conversation.topic}</p>}
    </header>
  )
}
