import type { ReactNode } from "react"

import type { SlackBlock } from "@data/scenes/model"

export type ColorScheme = "light" | "dark"

export interface BlockKitScopeProps {
  colorScheme: ColorScheme
  surface: "message" | "modal"
  /** Called with the `action_id` of the element that was used. */
  onAction(actionId: string): void
  children: ReactNode
}

export interface BlockListProps {
  blocks: SlackBlock[]
}

export interface MrkdwnTextProps {
  text: string
}
