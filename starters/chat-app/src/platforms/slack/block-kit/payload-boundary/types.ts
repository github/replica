import type { ReactNode } from "react"

export interface PayloadBoundaryProps {
  /** Where the payload sits, such as `blocks[2]`. Shown when it cannot be rendered. */
  location: string
  /** The boundary recovers when this changes, so fixing a payload clears the message. */
  payload: unknown
  children: ReactNode
}

export interface PayloadBoundaryState {
  message?: string
}
