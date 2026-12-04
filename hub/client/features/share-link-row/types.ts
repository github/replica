import type { ReactNode } from "react"

export interface ShareLinkDisplayData {
  buildLabel: ReactNode
  createdAt?: string
  createdLabel?: string
  expiresAt: string | null
  expiresLabel: string
  id: number | string
  label: string
  url: string
  /** Extra state, such as an export that is still being prepared. */
  statusLabel?: string
  protectedLabel?: string
  /** A short note shown under the copy control. */
  copyHint?: string
}

export interface ShareLinkRowProps {
  shareLink: Omit<ShareLinkDisplayData, "url"> & { url: string | null }
  className?: string
  copiedLabel: string
  copyErrorLabel: string
  copyLabel: string
  urlLabel?: string
  unavailableLabel?: string
  highlighted?: boolean
  children: ReactNode
}
