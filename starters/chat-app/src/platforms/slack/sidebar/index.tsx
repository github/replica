import { useId } from "react"

import { Avatar } from "../avatar"
import { AppsIcon, ChevronDownIcon, HashIcon } from "../icons"
import visually from "../visually-hidden.module.css"
import styles from "./styles.module.css"
import type { SidebarProps } from "./types"

type ItemKind = "channel" | "person" | "app"

function kindOfSection(title: string): ItemKind {
  if (/direct|message|people/i.test(title)) return "person"
  if (/\bapps?\b/i.test(title)) return "app"
  return "channel"
}

/** The channel list. Items only mark where the conversation sits, they do not navigate. */
export function Sidebar({ workspace, sections }: SidebarProps) {
  const idPrefix = useId()

  return (
    <nav aria-label={`${workspace} channels`} className={styles.sidebar}>
      <div className={styles.workspace}>
        <span className={styles.workspaceName}>{workspace}</span>
        <ChevronDownIcon size={14} />
      </div>
      <div className={styles.sections}>
        {sections.map((section, sectionIndex) => {
          const kind = kindOfSection(section.title)
          const headingId = `${idPrefix}-${sectionIndex}`

          return (
            <div
              aria-labelledby={headingId}
              className={styles.section}
              key={section.title}
              role="group"
            >
              <h2 className={styles.sectionTitle} id={headingId}>
                <ChevronDownIcon size={12} />
                {section.title}
              </h2>
              <ul className={styles.items}>
                {section.items.map((item) => (
                  <li
                    aria-current={item.active ? "page" : undefined}
                    className={styles.item}
                    data-active={item.active || undefined}
                    data-unread={item.unread || undefined}
                    key={item.label}
                  >
                    <span className={styles.itemIcon}>
                      {kind === "channel" && <HashIcon size={14} />}
                      {kind === "app" && <AppsIcon size={14} />}
                      {kind === "person" && <Avatar name={item.label} size={18} />}
                    </span>
                    <span className={styles.itemLabel}>{item.label}</span>
                    {item.unread && <span className={visually.hidden}>, unread</span>}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
    </nav>
  )
}
