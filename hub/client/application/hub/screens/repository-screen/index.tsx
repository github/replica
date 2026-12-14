import { useMemo, useState } from "react"
import {
  Navigate,
  useLocation,
  useNavigate,
  useNavigation,
  useRevalidator,
  useSearchParams,
} from "react-router"
import { z } from "zod"

import type { PrototypeViewMode } from "@components/prototype-view-mode-control/types"
import { RepositoriesShowPage } from "@pages/repositories-show-page"
import type { PrototypeAuthorResults } from "@utils/prototype-listing/types"
import type { RepositoryResponse, WorkspaceResponse } from "@application/hub/contracts/types"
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
  const query = draft.location === location ? draft.value : (search.get("q") ?? "")
  const view: PrototypeViewMode = search.get("view") === "list" ? "list" : "gallery"
  const preferenceKey = `replica:hub:prototype-author:v1:${workspace.viewer.id}:${data.repository.id}`
  const savedAuthor = useMemo(() => {
    if (search.has("author")) return null
    try {
      const saved = localStorage.getItem(preferenceKey)
      if (saved === null || saved === "" || saved === "me") return saved ?? ""
      if (z.uuid().safeParse(saved).success) return saved
      console.error("The saved prototype user filter is invalid.")
      localStorage.removeItem(preferenceKey)
    } catch {
      console.error("The prototype user filter could not be read.")
    }
    return ""
  }, [preferenceKey, search])

  function changeFilter(key: "q" | "author" | "view", value: string) {
    const next = new URLSearchParams(search)
    if (value || key === "author") next.set(key, value)
    else next.delete(key)
    if (key !== "view") next.delete("page")
    setSearch(next)
  }

  function changeAuthor(value: string) {
    let author = value
    try {
      localStorage.setItem(preferenceKey, value)
    } catch {
      console.error("The prototype user filter could not be saved.")
      author = ""
      try {
        localStorage.removeItem(preferenceKey)
      } catch {
        console.error("The saved prototype user filter could not be cleared.")
      }
    }
    changeFilter("author", author)
  }

  if (savedAuthor !== null) {
    const restoredSearch = new URLSearchParams(search)
    restoredSearch.set("author", savedAuthor)
    return (
      <Navigate
        key={location.key}
        replace
        to={{
          pathname: location.pathname,
          search: `?${restoredSearch}`,
          hash: location.hash,
        }}
      />
    )
  }

  return (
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
  )
}
