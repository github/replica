import type { ShareLinkDisplayData } from "@features/share-link-row/types"
import type { SharePasswordFormData } from "@features/share-password-fields/types"

export interface ShareLinkData extends ShareLinkDisplayData {
  createdAt: string
  createdLabel: string
  deletePath: string
  deletePrompt: string
  /** True while the public link does not work yet, such as an export still being prepared. */
  unavailable?: boolean
  /** False while a revocation is finishing. */
  canDelete?: boolean
  /** True for a public export link, whose reader ignores option settings. */
  publicExport?: boolean
  /** Present when the link's password can be added, replaced or, if optional, removed. */
  password?: { hasPassword: boolean; path: string }
}

export interface ShareLinkPasswordLabels {
  /** Opens the control for a link that has a password. */
  change: string
  /** Opens the control for a link without a password. */
  add: string
  save: string
  /** Offered only while passwords are optional. */
  remove: string
  /** Shown beside Remove password. */
  removeNote: string
  fields: SharePasswordFormData
}

export interface ShareLinkItemProps {
  controlQuery?: string
  managementBuildNumber?: number
  shareLink: ShareLinkData
  copiedLabel: string
  copyErrorLabel: string
  copyLabel: string
  deleteLabel: string
  /** Dismisses the delete confirmation. */
  cancelLabel: string
  openLabel: string
  canDelete?: boolean
  openInNewTab?: boolean
  busy?: boolean
  passwordLabels?: ShareLinkPasswordLabels
  /** A new value replaces the generated password, such as after a password is saved. */
  passwordDraftKey?: number
}
