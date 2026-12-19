import type { AdaptiveCardPayload } from "@data/scenes/model"

export type ColorScheme = "light" | "dark"

export interface AdaptiveCardViewProps {
  payload: AdaptiveCardPayload
  colorScheme: ColorScheme
  /** A message card has a border and a maximum width. A dialog card fills the dialog body. */
  appearance?: "message" | "dialog"
  /** Called with the `id` of a submitted, executed or toggled action. Actions without an id are ignored. */
  onAction(actionId: string): void
}

/** A card that was parsed and drawn into a detached element. */
export interface RenderedCard {
  element: HTMLElement
  /** Elements or actions the library skipped, such as `Action.Popover`. The rest of the card still renders. */
  skipped: string[]
}
