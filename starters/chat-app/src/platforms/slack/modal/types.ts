import type { SlackModalView } from "@data/scenes/model"

import type { ColorScheme } from "../block-kit/types"

export interface ModalProps {
  view: SlackModalView
  colorScheme: ColorScheme
  /** The submit button reports `submit`. Other actions report their `action_id`. */
  onAction(actionId: string): void
  onClose(): void
}
