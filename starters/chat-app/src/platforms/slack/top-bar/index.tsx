import { SearchIcon } from "../icons"
import styles from "./styles.module.css"
import type { TopBarProps } from "./types"

/** Decorative: the search field only sets the scene. */
export function TopBar({ workspace }: TopBarProps) {
  return (
    <div aria-hidden="true" className={styles.topBar}>
      <div className={styles.search}>
        <SearchIcon />
        <span>Search {workspace}</span>
      </div>
    </div>
  )
}
