import {
  CopilotIcon,
  LinkIcon,
  MarkGithubIcon,
  PaintbrushIcon,
  PeopleIcon,
  ShieldCheckIcon,
  SignOutIcon,
  GitBranchIcon,
} from "@primer/octicons-react"

import type { HubSettingsItem, HubSettingsLayoutData } from "@features/hub-settings-layout/types"
import type { WorkspaceNavData } from "@features/workspace-nav/types"

const administrationIcons = {
  admins: PeopleIcon,
  sharing: LinkIcon,
  sessions: SignOutIcon,
  copilot: CopilotIcon,
}

function present(
  item: Omit<HubSettingsItem, "path" | "label"> & {
    path?: string | null
    label?: string
  },
): HubSettingsItem[] {
  return item.path && item.label ? [{ ...item, path: item.path, label: item.label }] : []
}

/** Groups the workspace navigation's settings destinations for the Settings page. */
export function settingsNavigationData(
  navigation: WorkspaceNavData,
  selectedSection: string | null,
  view: HubSettingsLayoutData["view"],
): HubSettingsLayoutData {
  const personal = [
    ...present({
      section: "appearance",
      label: navigation.appearanceLabel,
      path: navigation.appearancePath,
      icon: PaintbrushIcon,
    }),
    ...present({
      section: "canvas",
      label: "Canvas connections",
      path: navigation.canvasConnectionsPath,
      icon: LinkIcon,
    }),
  ]
  const administration = [
    ...(navigation.administrationLinks ?? []).map((link) => ({
      ...link,
      icon: administrationIcons[link.section],
    })),
    ...present({
      section: "github",
      label: navigation.githubAppLabel,
      path: navigation.githubAppPath,
      icon: MarkGithubIcon,
      opensPage: true,
    }),
    ...present({
      section: "audit",
      label: navigation.securityAuditLabel,
      path: navigation.securityAuditPath,
      icon: ShieldCheckIcon,
      opensPage: true,
    }),
  ]
  return {
    title: navigation.hubSettingsLabel ?? "Settings",
    backLabel: "All settings",
    backPath: navigation.hubSettingsPath ?? "/settings",
    navigationLabel: "Settings sections",
    opensPageLabel: "opens a full page",
    groups: [
      { label: "Personal", items: personal },
      {
        label: "Repository",
        items: present({
          section: "branches",
          label: "Branch exclusions",
          path: navigation.branchExclusionsPath,
          icon: GitBranchIcon,
        }),
      },
      { label: "Administration", items: administration },
    ].filter((group) => group.items.length > 0),
    selectedSection,
    view,
  }
}
