import { Outlet, useLocation, useMatches, useOutletContext } from "react-router"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { hubWorkspace } from "@application/hub/view-models/hub-workspace"
import { settingsNavigationData } from "@application/hub/view-models/settings-navigation-data"
import { HubSettingsLayout } from "@features/hub-settings-layout"

import type { WorkspaceRouteHandle } from "../workspace/types"

/** Shows each settings route beside the Settings section list while keeping its URL. */
export default function SettingsLayout() {
  const workspace = useOutletContext<WorkspaceResponse | null>()
  const { search } = useLocation()
  const leaf = useMatches().at(-1)

  // Signed-out Canvas connection visits show sign-in without workspace chrome.
  if (!workspace) return <Outlet context={workspace} />

  const section = (leaf?.handle as WorkspaceRouteHandle | undefined)?.workspaceSection ?? "settings"
  const navigation = hubWorkspace(workspace, new URLSearchParams(search), section)
  const data = settingsNavigationData(
    navigation,
    section === "settings" ? null : section,
    /^\/settings\/?$/.test(leaf?.pathname ?? "") ? "list" : "section",
  )

  return (
    <HubSettingsLayout data={data}>
      <Outlet context={workspace} />
    </HubSettingsLayout>
  )
}
