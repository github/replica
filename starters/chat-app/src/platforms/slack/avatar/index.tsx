import styles from "./styles.module.css"
import type { AvatarProps } from "./types"

const fallbackColors = ["#6b4fbb", "#0f766e", "#b45309", "#1d4ed8", "#be185d", "#4d7c0f"]

function fallbackColor(name: string) {
  let total = 0
  for (const character of name) total += character.codePointAt(0) ?? 0
  return fallbackColors[total % fallbackColors.length]
}

/** A rounded square with the person's initial. The name is always shown next to it. */
export function Avatar({ name, color, size }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={styles.avatar}
      style={{
        background: color ?? fallbackColor(name),
        ...(size ? { width: size, height: size, fontSize: size * 0.45 } : undefined),
      }}
    >
      {Array.from(name.trim())[0]?.toUpperCase()}
    </span>
  )
}
