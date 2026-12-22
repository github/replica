import type { CSSProperties } from "react"

import styles from "./styles.module.css"
import type { AvatarProps } from "./types"

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("")
}

/** Initials on a colored tile. Decorative: the name is always shown next to it. */
export function Avatar({ name, color, shape = "circle", size = 32 }: AvatarProps) {
  const style: CSSProperties & Record<"--avatar-size" | "--avatar-color", string | undefined> = {
    "--avatar-size": `${size}px`,
    "--avatar-color": color,
  }

  return (
    <span className={styles.avatar} data-shape={shape} style={style} aria-hidden="true">
      {initials(name)}
    </span>
  )
}
