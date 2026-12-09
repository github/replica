import { useLocation } from "react-router"

import { BuildsIndexPage } from "@pages/builds-index-page"
import type { BuildHistoryResponse, WorkspaceResponse } from "@application/hub/contracts/types"
import { buildHistoryData } from "@application/hub/view-models/build-history-data"
import { useControlQuery } from "@hooks/use-prototype-control-query"
import { useShareFullScreenPreview } from "@hooks/use-share-full-screen-preview"

export function BuildHistoryScreen({
  workspace,
  data,
}: {
  workspace: WorkspaceResponse
  data: BuildHistoryResponse
}) {
  const location = useLocation()
  const preference = useShareFullScreenPreview()
  const controls = useControlQuery()

  return (
    <BuildsIndexPage
      data={buildHistoryData(workspace, data, new URLSearchParams(location.search))}
      controlQuery={controls.query}
      fullScreenPreview={preference.fullScreenPreview}
      preferenceError={preference.error || controls.notice}
    />
  )
}
