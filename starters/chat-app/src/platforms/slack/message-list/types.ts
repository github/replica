import type { SlackMessage } from "@data/scenes/model"

import type { ColorScheme } from "../block-kit/types"

export interface MessageListProps {
  messages: SlackMessage[]
  colorScheme: ColorScheme
  onAction(actionId: string): void
}
