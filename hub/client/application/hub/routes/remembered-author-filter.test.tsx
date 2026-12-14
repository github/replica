import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, onTestFinished, vi } from "vitest"

import type { WorkspaceResponse } from "@application/hub/contracts/types"
import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace, workspaceViewerId } from "./fixtures/authenticated-workspace"
import { previewHandlers } from "./fixtures/preview-handlers"
import { previewRecords } from "./fixtures/preview-records"
import { renderHubFlow } from "./fixtures/render-hub-flow"

function authorFilterApi(records = [previewRecords()]) {
  const author = {
    id: "33333333-3333-4333-8333-333333333333",
    login: "mona",
    name: "Mona",
    avatarUrl: null,
  }
  const api = stubHubFetch(
    ...authenticatedWorkspace(records.map(({ repository }) => repository)),
    ...records.flatMap((data) => [
      ...previewHandlers(data),
      http.get(`/api${data.galleryPath}/authors`, () =>
        Response.json({ authors: [author], nextCursor: null }),
      ),
      http.get(`/api${data.galleryPath}`, () =>
        Response.json({
          repository: data.repository,
          prototypes: [data.prototype],
          authors: [author],
          pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: 1 },
        }),
      ),
    ]),
  )
  return { api, author }
}

async function chooseAuthor(
  router: Awaited<ReturnType<typeof renderHubFlow>>,
  option: string | RegExp,
) {
  fireEvent.click(screen.getByRole("button", { name: /^User:/ }))
  const choice = await screen.findByRole("menuitemradio", { name: option })
  await router.settle(() => fireEvent.click(choice))
}

describe("remembered prototype User filter", () => {
  it("shows only my prototypes when no user filter is set or remembered", async () => {
    const data = previewRecords()
    const { api, author } = authorFilterApi([data])
    const otherPrototype = {
      ...data.prototype,
      id: "44444444-4444-4444-8444-444444444444",
      name: "Team prototype",
      authorId: author.id,
      authorLogin: author.login,
    }
    api.use(
      http.get(`/api${data.galleryPath}`, ({ request }) => {
        const mine = new URL(request.url).searchParams.get("author") === "me"
        return Response.json({
          repository: data.repository,
          prototypes: mine ? [data.prototype] : [data.prototype, otherPrototype],
          authors: [author],
          pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: mine ? 1 : 2 },
        })
      }),
    )

    await renderHubFlow(api, data.galleryPath)

    expect(screen.getByRole("button", { name: "User: Me" })).toBeVisible()
    const results = within(screen.getByRole("region", { name: "Prototypes" }))
    expect(results.getByRole("link", { name: data.prototype.name })).toBeVisible()
    expect(results.queryByRole("link", { name: otherPrototype.name })).not.toBeInTheDocument()
  })

  it.each([
    { choice: "Me", option: /^Me\b/, value: "me", label: "Me" },
    { choice: "All users", option: "All users", value: "", label: "All users" },
    {
      choice: "a specific user",
      option: /@mona\b/,
      value: "33333333-3333-4333-8333-333333333333",
      label: "@mona",
    },
  ])(
    "remembers $choice after leaving, returning and reloading",
    async ({ option, value, label }) => {
      const data = previewRecords()
      const { api } = authorFilterApi([data])
      let router = await renderHubFlow(api, `${data.galleryPath}?view=list`)
      if (value === "me") await chooseAuthor(router, "All users")
      await chooseAuthor(router, option)
      await router.settle(() =>
        fireEvent.click(
          within(screen.getByRole("region", { name: "Prototypes" })).getByRole("link", {
            name: data.prototype.name,
          }),
        ),
      )
      await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Prototypes" })))
      await waitFor(() =>
        expect(screen.getByRole("button", { name: `User: ${label}` })).toBeVisible(),
      )

      router.dispose()
      cleanup()
      router = await renderHubFlow(api, data.galleryPath)

      expect(await screen.findByRole("button", { name: `User: ${label}` })).toBeVisible()
      expect(new URLSearchParams(router.state.location.search).get("author") ?? "").toBe(value)
      const reads = api.requests.filter(
        ({ url }) => new URL(url).pathname === `/api${data.galleryPath}`,
      )
      expect(new URL(reads.at(-1)!.url).searchParams.get("author")).toBe(value || null)
    },
  )

  it.each(["", "me", "33333333-3333-4333-8333-333333333333"])(
    "honors an explicit author=%s without replacing the remembered choice",
    async (explicit) => {
      const data = previewRecords()
      const { api } = authorFilterApi([data])
      let router = await renderHubFlow(api, `${data.galleryPath}?author=`)
      const remembered = explicit === "me" ? /@mona\b/ : /^Me\b/
      const rememberedLabel = explicit === "me" ? "@mona" : "Me"
      const explicitLabel = explicit === "" ? "All users" : explicit === "me" ? "Me" : "@mona"
      await chooseAuthor(router, remembered)

      router.dispose()
      cleanup()
      router = await renderHubFlow(api, `${data.galleryPath}?author=${explicit}`)

      expect(screen.getByRole("button", { name: `User: ${explicitLabel}` })).toBeVisible()
      expect(new URLSearchParams(router.state.location.search).get("author")).toBe(explicit)
      await router.settle(() => router.navigate(data.path))
      await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Prototypes" })))

      expect(await screen.findByRole("button", { name: `User: ${rememberedLabel}` })).toBeVisible()
    },
  )

  it("keeps back and forward selections and does not add a restore history entry", async () => {
    const data = previewRecords()
    const { api } = authorFilterApi([data])
    const router = await renderHubFlow(api, `${data.galleryPath}?author=`)
    await chooseAuthor(router, /^Me\b/)
    await chooseAuthor(router, "All users")

    await router.go(-1)
    expect(screen.getByRole("button", { name: "User: Me" })).toBeVisible()
    await router.go(-1)
    expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()
    await router.go(1)
    expect(screen.getByRole("button", { name: "User: Me" })).toBeVisible()
    await router.go(1)
    expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()
    await router.go(-1)
    await router.settle(() => router.navigate(data.path))
    await router.settle(() => router.navigate(data.galleryPath))
    expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()
    await router.go(-1)
    expect(screen.getByTitle("Welcome, Build 3 preview")).toBeVisible()
  })

  it("restores a remembered user from the active Prototypes link on an explicit All users view", async () => {
    const data = previewRecords()
    const { api } = authorFilterApi([data])
    const router = await renderHubFlow(api, data.galleryPath)
    await chooseAuthor(router, /@mona\b/)
    await router.settle(() => router.navigate(`${data.galleryPath}?author=`))
    expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()

    await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Prototypes" })))

    expect(screen.getByRole("button", { name: "User: @mona" })).toBeVisible()
  })

  it.each([/^Me\b/, "All users", /@mona\b/])(
    "does not navigate when the active Prototypes link already shows the saved choice %s",
    async (option) => {
      const data = previewRecords()
      const { api } = authorFilterApi([data])
      const initial = option === "All users" ? data.galleryPath : `${data.galleryPath}?author=`
      const router = await renderHubFlow(api, initial)
      await chooseAuthor(router, option)
      const locationKey = router.state.location.key
      const requestCount = api.requests.length

      await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Prototypes" })))

      expect(router.state.location.key).toBe(locationKey)
      expect(api.requests).toHaveLength(requestCount)
    },
  )

  it("keeps the gallery visible while applying the default filter after leaving a search", async () => {
    const data = previewRecords()
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    onTestFinished(release)
    const { api } = authorFilterApi([data])
    const router = await renderHubFlow(api, `${data.galleryPath}?author=&q=welcome`)
    let readsAfterClick = 0
    api.use(
      http.get(`/api${data.galleryPath}`, async () => {
        readsAfterClick += 1
        if (readsAfterClick === 2) await pending
        return Response.json({
          repository: data.repository,
          prototypes: [data.prototype],
          authors: [],
          pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: 1 },
        })
      }),
    )

    fireEvent.click(screen.getByRole("link", { name: "Prototypes" }))
    await waitFor(() => expect(router.state.navigation.location?.search).toBe("?author=me"))

    expect(screen.getByRole("region", { name: "Prototypes" })).toBeVisible()
    await router.settle(() => release())
    expect(router.state.location.search).toBe("?author=me")
  })

  it("isolates choices by repository and signed-in viewer, even with the same login", async () => {
    const first = previewRecords()
    const second = previewRecords({
      repositoryId: "44444444-4444-4444-8444-444444444444",
    })
    second.repository.nameWithOwner = "github/another-prototype"
    const { api } = authorFilterApi([first, second])
    const router = await renderHubFlow(api, first.galleryPath)
    await chooseAuthor(router, /@mona\b/)

    await router.settle(() => router.navigate(second.galleryPath))
    expect(screen.getByRole("button", { name: "User: Me" })).toBeVisible()
    await chooseAuthor(router, "All users")
    await router.settle(() => router.navigate(first.galleryPath))
    expect(screen.getByRole("button", { name: "User: @mona" })).toBeVisible()

    const workspaceHandler = authenticatedWorkspace([first.repository, second.repository])[0]!
    const workspace = (await (
      await workspaceHandler.respond({
        request: new Request("http://localhost/api/workspace"),
        params: {},
      })
    ).json()) as WorkspaceResponse
    api.use(
      http.get("/api/workspace", () =>
        Response.json({
          ...workspace,
          viewer: { ...workspace.viewer, id: "55555555-5555-4555-8555-555555555555" },
        }),
      ),
    )
    router.dispose()
    cleanup()
    const otherViewer = await renderHubFlow(api, first.galleryPath)
    expect(screen.getByRole("button", { name: "User: Me" })).toBeVisible()
    await chooseAuthor(otherViewer, "All users")
    otherViewer.dispose()
    cleanup()
    api.use(workspaceHandler)
    await renderHubFlow(api, first.galleryPath)
    expect(screen.getByRole("button", { name: "User: @mona" })).toBeVisible()
  })

  it("falls back to All users without an error when saving a menu choice fails", async () => {
    const data = previewRecords()
    const { api } = authorFilterApi([data])
    const router = await renderHubFlow(api, `${data.galleryPath}?author=`)
    await chooseAuthor(router, /^Me\b/)
    const setItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(Storage.prototype, "setItem").mockImplementation((key, value) => {
      if (key.startsWith("replica:hub:prototype-author:")) {
        throw new DOMException("Storage is full", "QuotaExceededError")
      }
      setItem(key, value)
    })

    await chooseAuthor(router, /@mona\b/)

    expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()
    expect(new URLSearchParams(router.state.location.search).get("author") ?? "").toBe("")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByRole("region", { name: "Prototypes" })).toBeVisible()
  })

  it.each(["unreadable", "corrupt"])(
    "opens All users without an error when the saved choice is %s",
    async (failure) => {
      const data = previewRecords()
      const key = `replica:hub:prototype-author:v1:${workspaceViewerId}:${data.repository.id}`
      if (failure === "corrupt") localStorage.setItem(key, "{invalid")
      else {
        const getItem = localStorage.getItem.bind(localStorage)
        vi.spyOn(Storage.prototype, "getItem").mockImplementation((storedKey) => {
          if (storedKey === key) throw new DOMException("Storage is blocked", "SecurityError")
          return getItem(storedKey)
        })
      }
      const { api } = authorFilterApi([data])

      await renderHubFlow(api, data.galleryPath)

      expect(screen.getByRole("button", { name: "User: All users" })).toBeVisible()
      expect(screen.getByRole("region", { name: "Prototypes" })).toBeVisible()
      expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    },
  )
})
