import type { SceneChrome, TeamsMessage } from "@data/scenes/model"

import type { ColorScheme } from "../adaptive-card/types"

export interface MessageProps {
  message: TeamsMessage
  /** Channel posts are cards. Direct messages are chat bubbles. */
  conversationKind: SceneChrome["conversation"]["kind"]
  colorScheme: ColorScheme
  onAction(actionId: string): void
}
