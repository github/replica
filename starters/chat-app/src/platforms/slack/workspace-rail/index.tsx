import { Avatar } from "../avatar"
import { BellIcon, HomeIcon, MessageIcon, PlusIcon } from "../icons"
import styles from "./styles.module.css"
import type { WorkspaceRailProps } from "./types"

const destinations = [
  { label: "Home", Icon: HomeIcon },
  { label: "DMs", Icon: MessageIcon },
  { label: "Activity", Icon: BellIcon },
]

/** Decorative: the strip of workspace and navigation icons beside the sidebar. */
export function WorkspaceRail({ workspace }: WorkspaceRailProps) {
  return (
    <div aria-hidden="true" className={styles.rail}>
      <Avatar color="var(--slack-rail-tile)" name={workspace} size={36} />
      <ul className={styles.destinations}>
        {destinations.map(({ label, Icon }) => (
          <li className={styles.destination} key={label}>
            <span className={styles.icon}>
              <Icon size={18} />
            </span>
            {label}
          </li>
        ))}
      </ul>
      <span className={styles.add}>
        <PlusIcon size={18} />
      </span>
    </div>
  )
}
