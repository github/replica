import { useSyncExternalStore } from "react"
import { Navigate, useLocation, useOutletContext } from "react-router"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { hubWorkspace } from "@application/hub/view-models/hub-workspace"
import { settingsNavigationData } from "@application/hub/view-models/settings-navigation-data"

import type { WorkspaceRouteHandle } from "../workspace/types"

// Matches the two-pane breakpoint in features/hub-settings-layout/styles.css.
const twoPaneQuery = "(min-width: 64rem)"

export const handle = {
  workspaceSection: "settings",
  independentOfRepositoryNavigation: true,
} satisfies WorkspaceRouteHandle

export function meta() {
  return [{ title: "Settings - Replica Hub" }]
}

function subscribe(onChange: () => void) {
  const query = window.matchMedia(twoPaneQuery)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/** Narrow screens list the sections; wide screens open the first one beside the list. */
export default function SettingsIndex() {
  const workspace = useOutletContext<WorkspaceResponse>()
  const { search } = useLocation()
  const twoPane = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(twoPaneQuery).matches,
    () => false,
  )
  const navigation = hubWorkspace(workspace, new URLSearchParams(search), "settings")
  const first = settingsNavigationData(navigation, null, "list")
    .groups.flatMap(({ items }) => items)
    .find((item) => !item.opensPage)

  return twoPane && first ? <Navigate to={first.path} replace /> : null
}
