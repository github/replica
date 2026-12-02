import type { PrototypeWorkspaceData } from "@features/prototype-workspace"
import type { ShareLinkData, ShareLinkPasswordLabels } from "@features/share-link-item/types"
import type { ShareLinksFormData } from "@features/share-links-form/types"

export interface ShareLinksIndexPageData extends PrototypeWorkspaceData {
  controlSettingsIdentity?: string
  controlSettingsCopy?: { label: string; description: string }
  alert: string | null
  copyErrorLabel: string
  copiedLabel: string
  copyLabel: string
  deleteLabel: string
  description: string
  externalHeading: string
  externalDescription: string
  internalHeading: string
  internalDescription: string
  internalCopyLabel: string
  internalOpenLabel: string
  internalUnavailableLabel: string
  /** The Hub prototype page pinned to the selected successful Build. */
  internalLink?: { path: string; fullScreenAvailable: boolean }
  fullScreenPreviewLabel: string
  fullScreenUnavailableLabel: string
  emptyHeading: string
  emptyLabel: string
  form: ShareLinksFormData & { createPath: string }
  heading: string
  managementBuildNumber?: number
  noBuildHeading: string
  noBuildLabel: string
  notice: string | null
  openLabel: string
  pageTitle: string
  shareLinks: ShareLinkData[]
  publicSharingEnabled: boolean
  disabledLabel: string
  canManage?: boolean
  readOnlyLabel?: string
  openInNewTab?: boolean
  passwordLabels?: ShareLinkPasswordLabels
  /** Set when public share exports cannot copy the selected Build. */
  unshareableHeading?: string
  unshareableLabel?: string
  inactiveShareLinks?: Array<{
    id: number | string
    label: string
    stateLabel: string
    url: string
  }>
}
