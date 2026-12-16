import type { ReactNode, RefObject } from "react"

import type { AnchorPoint } from "@utils/review-anchor/types"

export interface NoteComposerProps {
  anchorPoint: AnchorPoint
  title: string
  closeLabel: string
  moveLabel: string
  closeDisabled?: boolean
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}
