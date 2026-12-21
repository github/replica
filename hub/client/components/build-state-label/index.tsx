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

/** Shows each Build state with a consistent label color and a spinner while running. */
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
      ) : null}
      <span className="build-state-label__text">{label}</span>
    </Label>
  )
}
