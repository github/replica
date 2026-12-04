import type { HubAdministrationPageData } from "@features/hub-administration-page/types"

type SharedData = HubAdministrationPageData & {
  emptyLabel: string
}

export interface SharePasswordRequirementData {
  heading: string
  statusLabel: string
  description: string
  operation: "require_passwords" | "allow_optional_passwords"
  submitLabel: string
  consequence: string
  confirmLabel: string
}

export type SharingSettingsPageData =
  | (SharedData & { accessDenied: true })
  | (SharedData & {
      accessDenied: false
      statusLabel: string
      operation: "enable" | "disable"
      submitPath: string
      submitLabel: string
      consequence: string
      confirmLabel: string
      verification: string
      /** Replaces the sharing form when the deployment turns public sharing on or off. */
      deploymentLabel?: string
      /** Present when public links can have a password. */
      passwordRequirement?: SharePasswordRequirementData
    })
