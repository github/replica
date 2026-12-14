import { Icon } from "../icons"
import styles from "./styles.module.css"
import type { ComposerProps } from "./types"

/** A disabled message box. Prototypes react to actions, not to new messages. */
export function Composer({ conversationKind }: ComposerProps) {
  const label = conversationKind === "channel" ? "Start a post" : "Type a message"

  return (
    <div className={styles.composer}>
      <div className={styles.box}>
        <input
          className={styles.input}
          type="text"
          placeholder={label}
          aria-label={label}
          disabled
        />
        <button className={styles.send} type="button" aria-label="Send" disabled>
          <Icon name="send" size={18} />
        </button>
      </div>
    </div>
  )
}
