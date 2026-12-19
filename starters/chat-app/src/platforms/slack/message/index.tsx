import { Avatar } from "../avatar"
import { BlockKit, BlockList, MrkdwnText } from "../block-kit"
import { EyeIcon } from "../icons"
import styles from "./styles.module.css"
import type { MessageProps } from "./types"

/** Like Slack, blocks win over `text`, which is then only the notification fallback. */
export function Message({ message, colorScheme, onAction }: MessageProps) {
  const { author, ephemeral, text, time } = message
  const blocks = message.blocks?.length ? message.blocks : undefined

  return (
    <li className={styles.message} data-ephemeral={ephemeral || undefined}>
      <Avatar color={author.color} name={author.name} />
      <div className={styles.content}>
        <div className={styles.meta}>
          <span className={styles.author}>{author.name}</span>
          {author.kind === "app" && <span className={styles.badge}>APP</span>}
          <span className={styles.time}>{time}</span>
        </div>
        {(blocks || text) && (
          <BlockKit colorScheme={colorScheme} onAction={onAction} surface="message">
            {blocks ? <BlockList blocks={blocks} /> : <MrkdwnText text={text ?? ""} />}
          </BlockKit>
        )}
        {ephemeral && (
          <p className={styles.private}>
            <EyeIcon size={14} />
            Only visible to you
          </p>
        )}
      </div>
    </li>
  )
}
