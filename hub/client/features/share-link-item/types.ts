import type { ShareLinkDisplayData } from "@features/share-link-row/types"

export interface ShareLinkData extends ShareLinkDisplayData {
  createdAt: string
  createdLabel: string
  deletePath: string
  deletePrompt: string
  /** True while the public link does not work yet, such as an export still being prepared. */
  unavailable?: boolean
  /** False while a revocation is finishing. */
  canDelete?: boolean
  /** Present when the link's password can be replaced or removed. */
  password?: { hasPassword: boolean; path: string }
}

export interface ShareLinkPasswordLabels {
  summary: string
  field: string
  hint: string
  save: string
  remove: string
}

export interface ShareLinkItemProps {
  controlQuery?: string
  managementBuildNumber?: number
  authenticityToken: string
  shareLink: ShareLinkData
  copiedLabel: string
  copyErrorLabel: string
  copyLabel: string
  deleteLabel: string
  openLabel: string
  canDelete?: boolean
  openInNewTab?: boolean
  busy?: boolean
  passwordLabels?: ShareLinkPasswordLabels
}
