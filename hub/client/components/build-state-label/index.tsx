import { StopIcon } from "@primer/octicons-react"
import { Label, Spinner } from "@primer/react"

import type { BuildStateLabelProps } from "./types"

import "./styles.css"

const stateVariants = {
  failed: "danger",
  queued: "secondary",
  running: "secondary",
  successful: "success",
  superseded: "default",
} as const

/** Shows each Build state with a consistent label color and progress or failure icon. */
export function BuildStateLabel({ label, state }: BuildStateLabelProps) {
  return (
    <Label
      className={`build-state-label build-state-label--${state}`}
      variant={stateVariants[state]}
      size="small"
    >
      {state === "running" ? (
        <Spinner
          size="small"
          srText={null}
          aria-hidden="true"
          className="build-state-label__spinner"
        />
      ) : state === "failed" ? (
        <StopIcon size={12} aria-hidden="true" />
      ) : null}
      <span className="build-state-label__text">{label}</span>
    </Label>
  )
}
