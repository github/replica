import { Icon } from "../icons"
import type { IconName } from "../icons/types"
import styles from "./styles.module.css"
import type { AppRailProps } from "./types"

const apps: {
  id: "activity" | "chat" | "teams" | "calendar" | "calls" | "files"
  label: string
}[] = [
  { id: "activity", label: "Activity" },
  { id: "chat", label: "Chat" },
  { id: "teams", label: "Teams" },
  { id: "calendar", label: "Calendar" },
  { id: "calls", label: "Calls" },
  { id: "files", label: "Files" },
]

function RailItem({ icon, label, current }: { icon: IconName; label: string; current?: boolean }) {
  return (
    <li className={styles.item} aria-current={current ? "page" : undefined}>
      <Icon name={icon} size={22} />
      <span className={styles.label}>{label}</span>
    </li>
  )
}

/** The vertical app bar. It is decorative in the prototype, so its items are not buttons. */
export function AppRail({ active }: AppRailProps) {
  return (
    <nav className={styles.rail} aria-label="App bar">
      <ul className={styles.list}>
        {apps.map((app) => (
          <RailItem key={app.id} icon={app.id} label={app.label} current={app.id === active} />
        ))}
        <RailItem icon="more" label="More" />
        <RailItem icon="apps" label="Apps" />
      </ul>
    </nav>
  )
}
