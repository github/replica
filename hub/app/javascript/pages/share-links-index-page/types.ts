import type { PrototypeWorkspaceData } from "@features/prototype-workspace"
import type { ShareLinkData } from "@features/share-link-item/types"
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
  internalHeading: string
  internalDescription: string
  internalCopyLabel: string
  internalOpenLabel: string
  fullScreenPreviewLabel: string
  internalUnavailableLabel: string
}
