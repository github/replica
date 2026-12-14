import { useMemo, useState } from "react"
import {
  Navigate,
  useLocation,
  useNavigate,
  useNavigation,
  useRevalidator,
  useSearchParams,
} from "react-router"

import type { PrototypeViewMode } from "@components/prototype-view-mode-control/types"
import { RepositoriesShowPage } from "@pages/repositories-show-page"
import type { PrototypeAuthorResults } from "@utils/prototype-listing/types"
import type { RepositoryResponse, WorkspaceResponse } from "@application/hub/contracts/types"
import { prototypeAuthorPreference } from "@application/hub/prototype-author-preference"
import { repositoryShowData } from "@application/hub/view-models/repository-show-data"

export function RepositoryScreen({
  workspace,
  data,
  loadAuthors,
}: {
  workspace: WorkspaceResponse
  data: RepositoryResponse
  loadAuthors: (
    query: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<PrototypeAuthorResults>
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const navigation = useNavigation()
  const revalidator = useRevalidator()
  const [search, setSearch] = useSearchParams()
  const [draft, setDraft] = useState({ location, value: search.get("q") ?? "" })
  const restoredFrom = (location.state as { restoredAuthorFrom?: string } | null)
    ?.restoredAuthorFrom
  if (draft.location !== location && draft.location.key === restoredFrom) {
    setDraft({ location, value: draft.value })
  }
  const query =
    draft.location === location || draft.location.key === restoredFrom
      ? draft.value
      : (search.get("q") ?? "")
  const view: PrototypeViewMode = search.get("view") === "list" ? "list" : "gallery"
  const preference = useMemo(
    () => prototypeAuthorPreference(workspace.viewer.id, data.repository.id),
    [workspace.viewer.id, data.repository.id],
  )
  const savedAuthor = useMemo(
    () => (search.has("author") ? null : preference.read()),
    [preference, search],
  )
  const restoreState = useMemo(() => ({ restoredAuthorFrom: location.key }), [location.key])
  const restoredSearch = new URLSearchParams(search)
  if (savedAuthor !== null) restoredSearch.set("author", savedAuthor)

  function changeFilter(key: "q" | "author" | "view", value: string) {
    const next = new URLSearchParams(restoredSearch)
    if (value || key === "author") next.set(key, value)
    else next.delete(key)
    if (key !== "view") next.delete("page")
    setSearch(next)
  }

  function changeAuthor(value: string) {
    changeFilter("author", preference.save(value) ? value : "")
  }

  return (
    <>
      {savedAuthor === null ? null : (
        <Navigate
          key={location.key}
          replace
          state={restoreState}
          to={{ pathname: location.pathname, search: `?${restoredSearch}`, hash: location.hash }}
        />
      )}
      <RepositoriesShowPage
        key={data.repository.id}
        data={repositoryShowData(workspace, data, search)}
        view={view}
        onViewChange={(value) => changeFilter("view", value === "gallery" ? "" : value)}
        controls={{
          query,
          pending: navigation.state !== "idle" || revalidator.state !== "idle",
          error: false,
          onQueryChange: (value) => {
            setDraft({ location, value })
            if (!value) changeFilter("q", "")
          },
          onQuerySubmit: () => changeFilter("q", query.trim()),
          onAuthorChange: changeAuthor,
          onNavigate: (path) => {
            void navigate(path)
          },
          onRetry: () => {
            void revalidator.revalidate()
          },
          loadAuthors,
        }}
      />
    </>
  )
}
