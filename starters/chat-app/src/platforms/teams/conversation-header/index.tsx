import { Avatar } from "../avatar"
import styles from "./styles.module.css"
import type { ConversationHeaderProps } from "./types"

const tabs = { channel: ["Posts", "Files"], direct: ["Chat", "Files"] } as const

/** The conversation name, optional topic, and a tab row. The tabs are decorative. */
export function ConversationHeader({ conversation }: ConversationHeaderProps) {
  const isChannel = conversation.kind === "channel"

  return (
    <header className={styles.header}>
      <div className={styles.title}>
        <Avatar
          name={conversation.name}
          shape={isChannel ? "square" : "circle"}
          size={isChannel ? 28 : 32}
        />
        <div className={styles.text}>
          <h2 className={styles.name}>{conversation.name}</h2>
          {conversation.topic && <p className={styles.topic}>{conversation.topic}</p>}
        </div>
      </div>
      <ul className={styles.tabs} aria-label="Conversation tabs">
        {tabs[conversation.kind].map((tab, index) => (
          <li key={tab} className={styles.tab} aria-current={index === 0 ? "page" : undefined}>
            {tab}
          </li>
        ))}
      </ul>
    </header>
  )
}
