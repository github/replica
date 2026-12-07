import type { ElementType } from "react"

export interface HubSettingsItem {
  section: string
  label: string
  path: string
  icon: ElementType
  /** Leaves Settings for a full page that needs more room or its own lifecycle. */
  opensPage?: boolean
}

export interface HubSettingsLayoutData {
  title: string
  backLabel: string
  backPath: string
  navigationLabel: string
  opensPageLabel: string
  groups: Array<{ label: string; items: HubSettingsItem[] }>
  selectedSection: string | null
  /** Narrow screens show either the section list or the open section. */
  view: "list" | "section"
}
