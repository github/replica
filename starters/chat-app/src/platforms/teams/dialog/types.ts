import type { TeamsDialog } from "@data/scenes/model"

import type { ColorScheme } from "../adaptive-card/types"

export interface DialogProps {
  dialog: TeamsDialog
  colorScheme: ColorScheme
  /** Called with the id of a card action in the dialog. */
  onAction(actionId: string): void
  /** Called by the close button and the Escape key. */
  onClose(): void
}
