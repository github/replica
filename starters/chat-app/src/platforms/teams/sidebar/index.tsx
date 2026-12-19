import { Avatar } from "../avatar"
import { Icon } from "../icons"
import styles from "./styles.module.css"
import type { SidebarProps } from "./types"

/** The channel or chat list. Its items are not links, because the prototype shows one conversation. */
export function Sidebar({ sections, conversationKind }: SidebarProps) {
  const isChannel = conversationKind === "channel"

  return (
    <aside className={styles.sidebar} aria-label={isChannel ? "Teams and channels" : "Chats"}>
      <div className={styles.header}>
        <h2 className={styles.heading}>{isChannel ? "Teams" : "Chat"}</h2>
        <span className={styles.compose}>
          <Icon name="compose" size={18} />
        </span>
      </div>
      <div className={styles.sections}>
        {sections.map((section) => (
          <section key={section.title} className={styles.section}>
            <h3 className={styles.sectionTitle}>
              {isChannel && <Avatar name={section.title} shape="square" size={24} />}
              <span className={styles.sectionName}>{section.title}</span>
              {isChannel && <Icon name="chevronDown" size={16} />}
            </h3>
            <ul className={styles.items}>
              {section.items.map((item) => (
                <li
                  key={item.label}
                  className={styles.item}
                  data-kind={conversationKind}
                  data-unread={item.unread ? "" : undefined}
                  aria-current={item.active ? "page" : undefined}
                >
                  {!isChannel && <Avatar name={item.label} size={32} />}
                  <span className={styles.label}>{item.label}</span>
                  {item.unread && <span className={styles.dot} role="img" aria-label="Unread" />}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </aside>
  )
}
