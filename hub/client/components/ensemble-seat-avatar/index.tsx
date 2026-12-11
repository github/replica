import type { EnsembleSeatId } from "@utils/ensemble-session/types"

import { ensembleSeatMarks } from "./constants"

import "./styles.css"

export interface EnsembleSeatAvatarProps {
  seat: EnsembleSeatId
  size?: 20 | 24 | 32 | 40
  className?: string
}

/** A seat's avatar, drawn in the geometric style of Hub's placeholder avatar. Decorative. */
export function EnsembleSeatAvatar({ seat, size = 32, className }: EnsembleSeatAvatarProps) {
  const mark = ensembleSeatMarks[seat]
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={`ensemble-seat-avatar ensemble-seat-avatar--${size}${className ? ` ${className}` : ""}`}
    >
      <circle cx="32" cy="32" r="32" style={{ fill: mark.background }} />
      <path d={mark.glyph} className="ensemble-seat-avatar__glyph" />
    </svg>
  )
}
