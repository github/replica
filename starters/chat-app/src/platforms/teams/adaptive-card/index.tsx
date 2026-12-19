import { Component, useEffect, useMemo, useRef } from "react"
import type { ReactNode } from "react"

import type { AdaptiveCardPayload } from "@data/scenes/model"

import { CardRenderError, renderCard } from "./render-card"
import styles from "./styles.module.css"
import type { AdaptiveCardViewProps } from "./types"

function CardProblems({ problems }: { problems: string[] }) {
  return (
    <div className={styles.error} role="alert">
      <p className={styles.errorTitle}>This card could not be rendered</p>
      <ul>
        {problems.map((problem, index) => (
          <li key={index}>{problem}</li>
        ))}
      </ul>
    </div>
  )
}

interface BoundaryProps {
  payload: AdaptiveCardPayload
  children: ReactNode
}

interface BoundaryState {
  error?: Error
  payload: AdaptiveCardPayload
}

/** Keeps one broken card from taking down the whole scene. It resets when the payload changes. */
class CardErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { payload: this.props.payload }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState) {
    return props.payload === state.payload ? null : { error: undefined, payload: props.payload }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <CardProblems
        problems={error instanceof CardRenderError ? error.problems : [error.message]}
      />
    )
  }
}

function isFullWidth(payload: AdaptiveCardPayload) {
  const msteams = payload.msteams
  return (
    typeof msteams === "object" &&
    msteams !== null &&
    "width" in msteams &&
    msteams.width === "Full"
  )
}

function CardMount({
  payload,
  colorScheme,
  appearance = "message",
  onAction,
}: AdaptiveCardViewProps) {
  const onActionRef = useRef(onAction)
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    onActionRef.current = onAction
  })

  const rendered = useMemo(
    () => renderCard(payload, colorScheme, (actionId) => onActionRef.current(actionId)),
    [payload, colorScheme],
  )

  useEffect(() => {
    const host = hostRef.current
    host?.replaceChildren(rendered.element)
    return () => host?.replaceChildren()
  }, [rendered])

  return (
    <div
      className={styles.frame}
      data-appearance={appearance}
      data-width={isFullWidth(payload) ? "full" : undefined}
    >
      <div ref={hostRef} className={styles.card} />
      {rendered.skipped.length > 0 && (
        <p className={styles.skipped}>Not rendered: {rendered.skipped.join(" ")}</p>
      )}
    </div>
  )
}

/** Draws an Adaptive Card with the `adaptivecards` library and a Teams-like host config. */
export function AdaptiveCardView(props: AdaptiveCardViewProps) {
  return (
    <CardErrorBoundary payload={props.payload}>
      <CardMount {...props} />
    </CardErrorBoundary>
  )
}
