import { BoldIcon, ItalicIcon, ListIcon, PlusIcon, SendIcon, SmileIcon } from "../icons"
import styles from "./styles.module.css"
import type { ComposerProps } from "./types"

/** Shows where people would type. Prototypes do not send messages, so the box is disabled. */
export function Composer({ conversation }: ComposerProps) {
  const label = `Message ${conversation.kind === "channel" ? "#" : ""}${conversation.name}`

  return (
    <div className={styles.composer}>
      <div className={styles.box}>
        <div aria-hidden="true" className={styles.tools}>
          <BoldIcon />
          <ItalicIcon />
          <ListIcon />
        </div>
        <textarea
          aria-label={label}
          className={styles.input}
          disabled
          placeholder={label}
          rows={1}
        />
        <div aria-hidden="true" className={styles.tools}>
          <PlusIcon />
          <SmileIcon />
          <span className={styles.send}>
            <SendIcon />
          </span>
        </div>
      </div>
    </div>
  )
}
