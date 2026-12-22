import type { RouteConfigEntry } from "@react-router/dev/routes"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ComponentType } from "react"
import {
  createBrowserRouter,
  RouterProvider,
  useLoaderData,
  type LoaderFunctionArgs,
  type RouteObject,
  type ShouldRevalidateFunction,
} from "react-router"
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest"

import { http, stubHubFetch, type HubHttpHandler } from "@/test/stub-hub-fetch"
import { stubHubSocket } from "@/test/stub-hub-socket"
import type { RepositoryRecord, WorkspaceResponse } from "@application/hub/contracts/types"
import * as hubApplication from "@application/hub-application"
import { HubThemeProvider } from "@components/hub-theme-provider"

import routes from "../routes"

const workspaceViewerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

type RouteModule = {
  default?: ComponentType<{ loaderData: unknown }>
  clientLoader?: (args: LoaderFunctionArgs & { serverLoader: () => Promise<never> }) => unknown
  shouldRevalidate?: ShouldRevalidateFunction
  ErrorBoundary?: ComponentType
  HydrateFallback?: ComponentType
  handle?: unknown
}

const routeModules = import.meta.glob<RouteModule>(
  ["../root.tsx", "./**/index.tsx", "!./fixtures/**"],
  { eager: true },
)

function applicationRoute(entry: RouteConfigEntry): RouteObject {
  const path =
    entry.file === "root.tsx" ? "../root.tsx" : `./${entry.file.replace(/^routes\//, "")}`
  const module = routeModules[path]
  if (!module) throw new Error(`Missing application route module: ${entry.file}`)
  const {
    default: Page,
    clientLoader,
    shouldRevalidate,
    ErrorBoundary,
    HydrateFallback,
    handle,
  } = module
  const common = {
    id: entry.id ?? entry.file.replace(/\.tsx$/, ""),
    path: entry.path,
    loader: clientLoader
      ? (args: LoaderFunctionArgs) =>
          clientLoader({
            ...args,
            serverLoader: () => Promise.reject(new Error("Use the real Hub API.")),
          })
      : undefined,
    shouldRevalidate,
    Component: Page ? () => <Page loaderData={useLoaderData()} /> : undefined,
    ErrorBoundary,
    HydrateFallback,
    handle,
  }
  return entry.index
    ? { ...common, index: true }
    : { ...common, children: entry.children?.map(applicationRoute) }
}

async function renderApplication(
  path: string,
  handlers: Parameters<typeof stubHubFetch>,
  onResponse?: (request: Request) => void,
) {
  const api = stubHubFetch(...handlers)
  if (onResponse) api.onResponse(onResponse)
  window.history.replaceState(null, "", path)
  const router = createBrowserRouter(
    [applicationRoute({ id: "root", file: "root.tsx", children: routes })],
    { window },
  )
  onTestFinished(() => router.dispose())
  await vi.waitFor(() => expect(router.state.initialized).toBe(true), { timeout: 10_000 })
  render(<RouterProvider router={router} />, { wrapper: HubThemeProvider })
  return router
}

function json(path: string, body: unknown): HubHttpHandler {
  return http.get(`${window.location.origin}${path}`, () => Response.json(body))
}

function workspaceApi(
  repositories: RepositoryRecord[],
  {
    provider = "github",
    respondToSession,
    respondToWorkspace,
    reviewInboxAvailable = false,
    role = "ADMINISTRATOR",
  }: {
    provider?: "github" | "local"
    respondToSession?: () => Response | undefined
    respondToWorkspace?: (
      request: Request,
      workspace: WorkspaceResponse,
    ) => Response | Promise<Response>
    reviewInboxAvailable?: boolean
    role?: "MEMBER" | "ADMINISTRATOR"
  } = {},
) {
  const user = {
    provider,
    login: provider === "local" ? "local-developer" : "octocat",
    name: provider === "local" ? "Local developer" : "The Octocat",
  }
  const workspace = {
    viewer: { id: workspaceViewerId, ...user, avatarUrl: null },
    capabilities: {
      createPrototypes: false,
      reviewPrototypes: false,
      manageSharing: false,
      administerHub: role === "ADMINISTRATOR",
    },
    repositories,
    reviewInboxAvailable,
    welcomeHidden: false,
  }
  return [
    http.get(
      "/api/auth/session",
      () =>
        respondToSession?.() ??
        Response.json({
          authenticated: true,
          membershipId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          userId: workspaceViewerId,
          ...user,
          role,
          reviewInboxAvailable,
        }),
    ),
    http.get(`${window.location.origin}/api/workspace`, ({ request }) =>
      respondToWorkspace ? respondToWorkspace(request, workspace) : Response.json(workspace),
    ),
  ]
}

function galleryApi(repository: RepositoryRecord, onRead?: (request: Request) => void) {
  return http.get(`${window.location.origin}/api/repositories/${repository.id}`, ({ request }) => {
    onRead?.(request)
    return Response.json({
      repository,
      prototypes: [],
      authors: [],
      pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: 0 },
    })
  })
}

function unreadMention(repository: RepositoryRecord, prototypeId: string, id = 7) {
  return {
    id,
    version: 1,
    actor: { login: "mona", name: "Mona", avatarUrl: null },
    kind: "mention",
    excerpt: "Please review the landing page.",
    createdAt: "2026-11-20T12:00:00.000Z",
    read: false,
    repository: repository.nameWithOwner,
    prototype: "Landing page",
    path: `/repositories/${repository.id}/prototypes/${prototypeId}?comment=${id}`,
    updatePath: `/api/notifications/${id}`,
    target: { prototypeId, threadId: id, commentId: id },
  }
}

function deferResponse() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  onTestFinished(release)
  return { pending, release }
}

function selectedRepository(nameWithOwner: string) {
  return screen.findByRole("button", { name: `Choose repository. ${nameWithOwner} selected` })
}

function sidebarDestinations() {
  return screen
    .getAllByRole("navigation", {
      name: /^(Repository navigation|Hub navigation|Security and settings)$/,
    })
    .flatMap((menu) => within(menu).getAllByRole<HTMLAnchorElement>("link"))
    .map((link) => {
      const url = new URL(link.href)
      url.searchParams.sort()
      return url.pathname + url.search
    })
    .sort()
}

// The workspace lazy-loads sign-in after setup resets modules; reuse the instance that shares this file's theme context.
beforeEach(() => {
  vi.doMock("@application/hub-application", () => hubApplication)
})

describe("real workspace navigation", () => {
  it("updates the collapsed sidebar's Inbox dot from navigation without extra Inbox reads", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const otherRepository = {
      ...repository,
      id: "22222222-2222-4222-8222-222222222222",
      nameWithOwner: "team/beta",
    }
    const galleryPath = `/repositories/${repository.id}`
    const createPath = `${galleryPath}/new`
    const inboxPath = `/notifications?repositoryId=${repository.id}`
    const prototypeId = "33333333-3333-4333-8333-333333333333"
    const mention = unreadMention(repository, prototypeId)
    let inboxHasUnread = false
    const inboxReads: (string | null)[] = []
    const galleryReads: (string | null)[] = []
    const router = await renderApplication(galleryPath, [
      ...workspaceApi([otherRepository, repository], {
        role: "MEMBER",
        reviewInboxAvailable: true,
        respondToWorkspace(request, workspace) {
          return Response.json(
            new URL(request.url).searchParams.get("view") === "navigation"
              ? { ...workspace, inboxHasUnread }
              : workspace,
          )
        },
      }),
      galleryApi(repository, (request) =>
        galleryReads.push(new URL(request.url).searchParams.get("q")),
      ),
      json(`/api/repositories/${repository.id}/templates`, {
        repository,
        templates: [],
        canCreate: true,
      }),
      http.get(`${window.location.origin}/api/notifications/inbox`, ({ request }) => {
        const limit = new URL(request.url).searchParams.get("limit")
        inboxReads.push(limit)
        return Response.json({
          notifications: limit === "50" ? [mention] : [],
          nextBefore: null,
          unreadCount: limit === "50" ? 1 : 0,
        })
      }),
    ])

    function mainNavigation() {
      return screen.getByRole("navigation", { name: "Repository navigation" })
    }

    function navLink(name: string | RegExp) {
      return within(mainNavigation()).getByRole("link", { name })
    }

    expect(navLink("Inbox")).toBeVisible()
    expect(navLink("Prototypes")).toHaveAttribute("aria-current", "page")
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))
    const originalNavigation = mainNavigation()

    function expectNavigation(destination: string, path: string) {
      const current = mainNavigation()
      expect.soft(current === originalNavigation, `Same navigation on ${destination}`).toBe(true)
      expect
        .soft(
          screen.queryByRole("button", { name: "Expand sidebar", expanded: false }) !== null,
          `Collapsed navigation on ${destination}`,
        )
        .toBe(true)
      expect(
        screen.getByRole("button", {
          name: `Choose repository. ${repository.nameWithOwner} selected`,
        }),
      ).toBeEnabled()
      expect(within(current).getByRole("link", { current: "page" })).toHaveAttribute("href", path)
      expect(window.location.pathname + window.location.search).toBe(
        destination === "Prototypes" ? `${path}?author=` : path,
      )
    }

    inboxHasUnread = true
    fireEvent.click(navLink("Create"))
    expect(await screen.findByRole("heading", { name: "What should we create?" })).toBeVisible()
    expectNavigation("Create", createPath)
    expect(inboxReads).toEqual([])
    const unreadLink = navLink("Inbox, unread notifications")
    expect(unreadLink).toBeVisible()
    expect(unreadLink).not.toHaveTextContent(/\d/)

    inboxHasUnread = false
    fireEvent.click(unreadLink)
    const inbox = await screen.findByRole("region", { name: "Inbox" })
    expect(await within(inbox).findByText(mention.excerpt)).toBeVisible()
    expect(within(inbox).getByText(/^1 unread\b/)).toBeInTheDocument()
    expect(navLink("Inbox")).toBeVisible()
    expectNavigation("Inbox", inboxPath)

    inboxHasUnread = true
    fireEvent.click(navLink("Prototypes"))
    expect(await screen.findByRole("heading", { name: "Prototypes" })).toBeVisible()
    await waitFor(() => expect(window.location.search).toBe("?author="))
    expectNavigation("Prototypes", galleryPath)
    expect(navLink("Inbox, unread notifications")).toBeVisible()

    inboxHasUnread = false
    const searchBox = screen.getByRole("searchbox", { name: "Search prototypes" })
    fireEvent.change(searchBox, { target: { value: "landing" } })
    fireEvent.keyDown(searchBox, { key: "Enter" })
    expect(await screen.findByRole("heading", { name: "No prototypes found" })).toBeVisible()
    expect(new URLSearchParams(window.location.search).get("q")).toBe("landing")
    expect(new URLSearchParams(window.location.search).get("author")).toBe("")
    expect(galleryReads).toContain("landing")
    expect(navLink("Inbox")).toBeVisible()

    act(() => window.history.back())
    await waitFor(() =>
      expect(screen.getByRole("searchbox", { name: "Search prototypes" })).toHaveValue(""),
    )
    expect(window.location.pathname + window.location.search).toBe(`${galleryPath}?author=`)
    await act(() => router.navigate(`${galleryPath}#prototypes`))
    expect(window.location.hash).toBe("#prototypes")
    expect(inboxReads).toEqual(["50"])
  }, 15_000)

  it("keeps the same viewer's Inbox dot when the preview, list, or navigation cannot refresh it", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const galleryPath = `/repositories/${repository.id}`
    const inboxReads: (string | null)[] = []
    let navigation: "unread" | "missing" | "unavailable" | "role-changed" = "unread"
    let previewAvailable = false
    const router = await renderApplication(galleryPath, [
      ...workspaceApi([repository], {
        reviewInboxAvailable: true,
        respondToWorkspace(request, workspace) {
          if (new URL(request.url).searchParams.get("view") !== "navigation") {
            return Response.json(workspace)
          }
          if (navigation === "unavailable") return new Response(null, { status: 503 })
          if (navigation === "unread") {
            return Response.json({ ...workspace, inboxHasUnread: true })
          }
          if (navigation === "role-changed") {
            return Response.json({
              ...workspace,
              capabilities: { ...workspace.capabilities, administerHub: false },
            })
          }
          return Response.json(workspace)
        },
      }),
      galleryApi(repository),
      json("/api/administrators", { administrators: [], nextCursor: null }),
      http.get(`${window.location.origin}/api/notifications/inbox`, ({ request }) => {
        const limit = new URL(request.url).searchParams.get("limit")
        inboxReads.push(limit)
        if (limit === "10" && previewAvailable) {
          return Response.json({ notifications: [], nextBefore: null, unreadCount: 0 })
        }
        return new Response(null, { status: 503 })
      }),
    ])
    const dot = { name: "Inbox, unread notifications" }
    const inboxLink = screen.getByRole<HTMLAnchorElement>("link", dot)
    fireEvent.focus(inboxLink)
    const preview = await screen.findByRole("region", { name: "Inbox" })
    const retryPreview = await within(preview).findByRole("button", { name: "Retry" })
    expect(screen.getByRole("link", dot)).toBeVisible()

    previewAvailable = true
    fireEvent.click(retryPreview)
    expect(await within(preview).findByText(/^No unread activity\./)).toBeVisible()
    expect(screen.getByRole("link", dot)).toBeVisible()

    fireEvent.blur(inboxLink)
    await act(() => router.navigate(inboxLink.pathname + inboxLink.search))
    const inbox = screen.getByRole("region", { name: "Inbox" })
    expect(await within(inbox).findByRole("button", { name: "Retry" })).toBeVisible()
    expect(screen.getByRole("link", dot)).toBeVisible()

    navigation = "missing"
    await act(() => router.navigate(galleryPath))
    expect(screen.getByRole("heading", { name: "Prototypes" })).toBeVisible()
    expect(screen.getByRole("link", dot)).toBeVisible()

    navigation = "unavailable"
    await act(() => router.navigate(`/settings/administrators?repositoryId=${repository.id}`))
    expect(screen.getByRole("heading", { name: "Hub administrators" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Repository navigation unavailable" })).toBeDisabled()
    expect(screen.getByRole("link", dot)).toBeVisible()
    expect(inboxReads).toEqual(["10", "10", "50"])

    navigation = "role-changed"
    await act(() => router.navigate(galleryPath))
    expect(screen.queryByRole("link", { name: "Hub administrators" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", dot)).toBeVisible()
  }, 15_000)

  it("updates the sidebar unread indicator after saved changes from the preview and Inbox", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false },
    }
    const mention = unreadMention(repository, "33333333-3333-4333-8333-333333333333")
    let activity = mention
    const save = deferResponse()
    const patch = vi.fn()
    let refreshedInbox = false
    let rejectUnread = true
    await renderApplication(`/repositories/${repository.id}`, [
      ...workspaceApi([repository], {
        reviewInboxAvailable: true,
        respondToWorkspace(request, workspace) {
          return Response.json(
            new URL(request.url).searchParams.get("view") === "navigation"
              ? { ...workspace, inboxHasUnread: !activity.read }
              : workspace,
          )
        },
      }),
      galleryApi(repository),
      http.get("/api/notifications/inbox", ({ request }) => {
        if (activity.read && new URL(request.url).searchParams.get("limit") === "50") {
          refreshedInbox = true
        }
        return Response.json({
          notifications: [activity],
          nextBefore: null,
          unreadCount: activity.read ? 0 : 1,
        })
      }),
      http.patch(mention.updatePath, async ({ request }) => {
        const body = (await request.json()) as { notification: { read: boolean } }
        patch(body)
        const { read } = body.notification
        if (read) await save.pending
        else if (rejectUnread) return new Response(null, { status: 503 })
        activity = { ...activity, read, version: activity.version + 1 }
        return Response.json({ read, version: activity.version })
      }),
    ])

    const dot = { name: "Inbox, unread notifications" }
    const markRead = { name: `Mark as read: ${mention.actor.login}` }
    const markUnread = { name: `Mark as unread: ${mention.actor.login}` }
    function unreadDot() {
      return document.querySelector(".repository-navigation__unread")
    }
    expect(unreadDot()).toBeVisible()
    fireEvent.mouseEnter(screen.getByRole("link", dot))
    const preview = await screen.findByRole("region", { name: "Inbox" })
    fireEvent.click(await within(preview).findByRole("button", markRead))
    await waitFor(() =>
      expect(patch).toHaveBeenCalledExactlyOnceWith({
        notification: { read: true, version: mention.version },
      }),
    )

    fireEvent.click(within(preview).getByRole("link", { name: "View all" }))
    expect(await screen.findByRole("heading", { name: "Inbox", level: 1 })).toBeVisible()
    expect(preview).not.toBeInTheDocument()
    const inbox = screen.getByRole("region", { name: "Inbox" })
    expect(await within(inbox).findByRole("button", markRead)).toBeVisible()
    expect(within(inbox).getByText(/^1 unread\b/)).toBeInTheDocument()

    save.release()
    expect(await within(inbox).findByRole("button", markUnread)).toBeVisible()
    await waitFor(() => {
      expect(refreshedInbox).toBe(true)
      expect(within(inbox).queryByLabelText(/^\d+ unread\b/)).not.toBeInTheDocument()
    })
    await waitFor(() => expect(unreadDot(), "sidebar unread dot after reading all").toBeNull())
    expect(screen.getByRole("link", { name: "Inbox" })).toBeVisible()
    expect(screen.queryByRole("link", dot)).not.toBeInTheDocument()

    fireEvent.click(within(inbox).getByRole("button", markUnread))
    const retry = await within(inbox).findByRole("button", { name: "Retry" })
    expect(screen.getByRole("link", { name: "Inbox" })).toBeVisible()
    expect(unreadDot()).not.toBeInTheDocument()

    rejectUnread = false
    fireEvent.click(retry)
    fireEvent.click(await within(inbox).findByRole("button", markUnread))
    expect(await screen.findByRole("link", dot)).toBeVisible()
    expect(unreadDot()).toBeVisible()
  })

  it("loads older Inbox activity and restarts paging when Unread is selected", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
    }
    const newest = unreadMention(repository, "33333333-3333-4333-8333-333333333333")
    const read = {
      ...newest,
      id: 6,
      excerpt: "Previously read feedback.",
      read: true,
      updatePath: "/api/notifications/6",
    }
    const older = {
      ...newest,
      id: 5,
      excerpt: "Older unread feedback.",
      updatePath: "/api/notifications/5",
    }
    const reads: [before: string | null, unread: string | null][] = []
    await renderApplication(`/notifications?repositoryId=${repository.id}`, [
      ...workspaceApi([repository], { reviewInboxAvailable: true, role: "MEMBER" }),
      http.get("/api/notifications/inbox", ({ request }) => {
        const query = new URL(request.url).searchParams
        const before = query.get("before")
        const unread = query.get("unread")
        reads.push([before, unread])
        return Response.json({
          notifications: before ? [older] : unread ? [newest, older] : [newest, read],
          nextBefore: before || unread ? null : read.id,
          unreadCount: 2,
        })
      }),
    ])

    const inbox = within(await screen.findByRole("region", { name: "Inbox" }))
    fireEvent.click(await screen.findByRole("button", { name: "Load more" }))
    expect(await inbox.findByText(older.excerpt)).toBeVisible()
    expect(within(inbox.getByRole("list", { name: "" })).getAllByRole("listitem")).toHaveLength(3)
    expect(inbox.getByText(newest.excerpt)).toBeVisible()
    expect(inbox.getByText(read.excerpt)).toBeVisible()
    expect(reads[0]).toEqual([null, null])
    expect(reads.at(-1)).toEqual([String(read.id), null])

    fireEvent.click(inbox.getByRole("button", { name: "Unread" }))
    await waitFor(() => {
      expect(reads.at(-1)).toEqual([null, "true"])
      expect(within(inbox.getByRole("list", { name: "" })).getAllByRole("listitem")).toHaveLength(2)
    })
    expect(new URLSearchParams(location.search).get("unread")).toBe("true")
    expect(inbox.getByText(newest.excerpt)).toBeVisible()
    expect(inbox.getByText(older.excerpt)).toBeVisible()
    expect(inbox.queryByText(read.excerpt)).not.toBeInTheDocument()
  })

  it("opens Create, Inbox, and Hub settings while repository permissions are pending", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const permission = deferResponse()
    const navigationReads = vi.fn()
    const permissionReads = vi.fn()
    const rosterRead = vi.fn()
    const inboxPath = `/notifications?repositoryId=${repository.id}`
    const createPath = `/repositories/${repository.id}/new`
    const router = await renderApplication(inboxPath, [
      ...workspaceApi([repository], {
        reviewInboxAvailable: true,
        async respondToWorkspace(request, workspace) {
          const query = new URL(request.url).searchParams
          if (query.get("view") === "navigation") {
            navigationReads()
            return Response.json({ ...workspace, repositoryPermissionsAvailable: true })
          }
          permissionReads(query.get("repositoryId"))
          await permission.pending
          return Response.json(workspace)
        },
      }),
      json("/api/notifications/inbox", { notifications: [], nextBefore: null, unreadCount: 0 }),
      http.get(`${window.location.origin}/api/administrators`, () => {
        rosterRead()
        return Response.json({ administrators: [], nextCursor: null })
      }),
      json(`/api/repositories/${repository.id}/templates`, {
        repository,
        templates: [],
        canCreate: true,
      }),
    ])
    expect(screen.getByRole("heading", { name: "Inbox" })).toBeVisible()
    await waitFor(() => expect(permissionReads).toHaveBeenCalledExactlyOnceWith(repository.id))

    fireEvent.click(screen.getByRole("link", { name: "Create" }))
    expect(await screen.findByRole("heading", { name: "What should we create?" })).toBeVisible()
    expect(router.state.location.pathname).toBe(createPath)

    fireEvent.click(screen.getByRole("link", { name: "Inbox" }))
    expect(await screen.findByRole("heading", { name: "Inbox" })).toBeVisible()
    expect(router.state.location.pathname + router.state.location.search).toBe(inboxPath)
    expect(navigationReads).toHaveBeenCalledTimes(3)
    expect(permissionReads).toHaveBeenCalledExactlyOnceWith(repository.id)

    fireEvent.click(screen.getByRole("link", { name: "Settings" }))
    const settings = await screen.findByRole("navigation", { name: "Settings sections" })
    expect(router.state.location.pathname).toBe("/settings")
    fireEvent.click(within(settings).getByRole("link", { name: "Hub administrators" }))
    await vi.waitFor(() => expect(rosterRead).toHaveBeenCalledOnce())
    expect(await screen.findByRole("heading", { name: "Hub administrators" })).toBeVisible()
    expect(router.state.location.pathname).toBe("/settings/administrators")
    expect(navigationReads).toHaveBeenCalledTimes(5)
    expect(permissionReads).toHaveBeenCalledExactlyOnceWith(repository.id)
  })

  it("refreshes the workspace when switching repositories and ignores a late grant for the old repository", async () => {
    const first = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const next = {
      ...first,
      id: "22222222-2222-4222-8222-222222222222",
      nameWithOwner: "team/beta",
    }
    const firstPermission = deferResponse()
    const nextPermission = deferResponse()
    const grants = new Map([
      [first.id, { permission: firstPermission, capabilities: { administerRepository: true } }],
      [next.id, { permission: nextPermission, capabilities: { managePrototypeListings: true } }],
    ])
    const navigationReads = vi.fn()
    const permissionReads = new Map<string, AbortSignal>()
    await renderApplication(`/repositories/${first.id}`, [
      ...workspaceApi([first, next], {
        role: "MEMBER",
        async respondToWorkspace(request, workspace) {
          const query = new URL(request.url).searchParams
          if (query.get("view") === "navigation") {
            navigationReads()
            return Response.json({ ...workspace, repositoryPermissionsAvailable: true })
          }
          const repositoryId = query.get("repositoryId") ?? ""
          const grant = grants.get(repositoryId)
          if (!grant) return Response.json({ error: "Repository not found" }, { status: 404 })
          permissionReads.set(repositoryId, request.signal)
          await grant.permission.pending
          return Response.json({
            ...workspace,
            repositories: workspace.repositories.map((repository) =>
              repository.id === repositoryId
                ? {
                    ...repository,
                    capabilities: { ...repository.capabilities, ...grant.capabilities },
                  }
                : repository,
            ),
          })
        },
      }),
      galleryApi(first),
      galleryApi(next),
    ])
    await waitFor(() => expect([...permissionReads.keys()]).toEqual([first.id]))

    fireEvent.click(await selectedRepository(first.nameWithOwner))
    fireEvent.click(await screen.findByRole("menuitem", { name: next.nameWithOwner }))
    expect(await selectedRepository(next.nameWithOwner)).toBeVisible()
    await waitFor(() => {
      expect([...permissionReads.keys()]).toEqual([first.id, next.id])
      expect(permissionReads.get(first.id)?.aborted).toBe(true)
    })
    expect(navigationReads).toHaveBeenCalledTimes(4)
    expect(screen.queryByRole("link", { name: "Edit prototype listings" })).not.toBeInTheDocument()

    nextPermission.release()
    const editListings = await screen.findByRole("link", { name: "Edit prototype listings" })
    expect(editListings).toHaveAttribute("href", `/repositories/${next.id}/prototypes/manage`)

    await act(() => {
      firstPermission.release()
      return firstPermission.pending
    })
    expect(screen.getByRole("link", { name: "Edit prototype listings" })).toBeVisible()
    fireEvent.click(screen.getByRole("link", { name: "Settings" }))
    const settings = await screen.findByRole("navigation", { name: "Settings sections" })
    expect(within(settings).getByRole("link", { name: "Appearance" })).toBeVisible()
    expect(within(settings).queryByRole("link", { name: /^Security audit/ })).toBeNull()
  })

  it("refreshes repository choices on a search change but skips idle clicks on the current default view", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const galleryPath = `/repositories/${repository.id}`
    const galleryReads = vi.fn<(query: string | null) => void>()
    const workspaceReads = vi.fn()
    const removedRepository = {
      ...repository,
      id: "22222222-2222-4222-8222-222222222222",
      nameWithOwner: "team/beta",
    }
    let repositories = [repository, removedRepository]
    const router = await renderApplication(`${galleryPath}?q=prototype`, [
      ...workspaceApi([repository], {
        role: "MEMBER",
        respondToWorkspace(_request, workspace) {
          workspaceReads()
          return Response.json({ ...workspace, repositories })
        },
      }),
      galleryApi(repository, (request) => galleryReads(new URL(request.url).searchParams.get("q"))),
    ])

    const picker = await selectedRepository(repository.nameWithOwner)
    fireEvent.click(picker)
    expect(screen.getByRole("menuitem", { name: removedRepository.nameWithOwner })).toBeVisible()
    fireEvent.click(picker)

    repositories = [repository]
    fireEvent.click(screen.getByRole("link", { name: "Prototypes" }))
    await waitFor(() => expect(router.state.location.search).toBe("?author="))
    expect(galleryReads.mock.calls).toEqual([["prototype"], ["prototype"], [null], [null]])
    fireEvent.click(await selectedRepository(repository.nameWithOwner))
    expect(screen.getByRole("menuitem", { name: repository.nameWithOwner })).toBeVisible()
    expect(
      screen.queryByRole("menuitem", { name: removedRepository.nameWithOwner }),
    ).not.toBeInTheDocument()
    fireEvent.click(await selectedRepository(repository.nameWithOwner))
    expect(workspaceReads).toHaveBeenCalledTimes(4)

    const locationKey = router.state.location.key
    expect(fireEvent.click(screen.getByRole("link", { name: "Prototypes" }))).toBe(false)
    expect(router.state.location.key).toBe(locationKey)
    expect(router.state.navigation.state).toBe("idle")
    expect(galleryReads).toHaveBeenCalledTimes(4)
    expect(workspaceReads).toHaveBeenCalledTimes(4)

    await act(() => router.revalidate())
    expect(galleryReads).toHaveBeenCalledTimes(5)
    expect(workspaceReads).toHaveBeenCalledTimes(5)
  })

  it("stays on Prototypes when its active link is clicked while Create is loading", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const path = `/repositories/${repository.id}`
    const create = deferResponse()
    const templateRead = vi.fn()
    const router = await renderApplication(path, [
      ...workspaceApi([repository], { role: "MEMBER" }),
      galleryApi(repository),
      http.get(`${window.location.origin}/api${path}/templates`, async () => {
        templateRead()
        await create.pending
        return Response.json({ repository, templates: [], canCreate: true })
      }),
    ])

    fireEvent.click(screen.getByRole("link", { name: "Create" }))
    await waitFor(() => expect(templateRead).toHaveBeenCalledOnce())
    expect(router.state.navigation.location?.pathname).toBe(`${path}/new`)

    fireEvent.click(screen.getByRole("link", { name: "Prototypes", current: "page" }))
    await waitFor(() => expect(router.state.navigation.state).toBe("idle"))
    await act(() => {
      create.release()
      return create.pending
    })

    expect(router.state.location.pathname).toBe(path)
    expect(await screen.findByRole("heading", { name: "Prototypes" })).toBeVisible()
  })

  it("drops Hub administrator links on a same-repository transition after a role change", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
    }
    let administerHub = true
    await renderApplication(`/welcome?repositoryId=${repository.id}`, [
      ...workspaceApi([repository], {
        respondToWorkspace(_request, workspace) {
          return Response.json({
            ...workspace,
            capabilities: { ...workspace.capabilities, administerHub },
          })
        },
      }),
      galleryApi(repository),
    ])
    fireEvent.click(screen.getByRole("link", { name: "Settings" }))
    const adminSettings = await screen.findByRole("navigation", { name: "Settings sections" })
    expect(within(adminSettings).getByRole("link", { name: "Hub administrators" })).toBeVisible()

    administerHub = false
    fireEvent.click(screen.getByRole("link", { name: "Prototypes" }))

    expect(await screen.findByRole("heading", { name: "Prototypes" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Account menu for @octocat" })).toBeVisible()
    fireEvent.click(screen.getByRole("link", { name: "Settings" }))
    const memberSettings = await screen.findByRole("navigation", { name: "Settings sections" })
    expect(within(memberSettings).getByRole("link", { name: "Appearance" })).toBeVisible()
    expect(
      within(memberSettings).queryByRole("link", { name: "Hub administrators" }),
    ).not.toBeInTheDocument()
    expect(
      within(memberSettings).queryByRole("list", { name: "Administration" }),
    ).not.toBeInTheDocument()
  })

  it.each(["an unavailable result", "a failed request"] as const)(
    "can retry a background permission check after %s",
    async (failure) => {
      const repository = {
        id: "11111111-1111-4111-8111-111111111111",
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        capabilities: { reviewPrototypes: true, manageSharing: false },
      }
      const permissionReads = vi.fn()
      await renderApplication(`/repositories/${repository.id}`, [
        ...workspaceApi([repository], {
          role: "MEMBER",
          respondToWorkspace(request, workspace) {
            if (new URL(request.url).searchParams.get("view") === "navigation") {
              return Response.json({ ...workspace, repositoryPermissionsAvailable: true })
            }
            permissionReads()
            const firstCheck = permissionReads.mock.calls.length === 1
            if (firstCheck && failure === "a failed request") return Response.error()
            return Response.json({
              ...workspace,
              repositories: [
                {
                  ...repository,
                  capabilities: {
                    ...repository.capabilities,
                    repositoryPermissionUnavailable: firstCheck,
                    administerRepository: !firstCheck,
                  },
                },
              ],
            })
          },
        }),
        galleryApi(repository),
      ])

      await screen.findByRole("button", { name: "Retry permission check" })
      fireEvent.click(screen.getByRole("link", { name: "Settings" }))
      const unchecked = await screen.findByRole("navigation", { name: "Settings sections" })
      expect(within(unchecked).getByRole("link", { name: "Appearance" })).toBeVisible()
      expect(within(unchecked).queryByRole("link", { name: /^Security audit/ })).toBeNull()
      fireEvent.click(screen.getByRole("link", { name: "Prototypes" }))

      expect(await screen.findByRole("heading", { name: "Prototypes" })).toBeVisible()
      const retry = screen.getByRole("button", { name: "Retry permission check" })
      expect(permissionReads).toHaveBeenCalledOnce()

      fireEvent.click(retry)

      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Retry permission check" }),
        ).not.toBeInTheDocument(),
      )
      expect(permissionReads).toHaveBeenCalledTimes(2)
      fireEvent.click(screen.getByRole("link", { name: "Settings" }))
      const settings = await screen.findByRole("navigation", { name: "Settings sections" })
      expect(
        within(settings).getByRole("link", { name: "Security audit, opens a full page" }),
      ).toHaveAttribute("href", `/settings/audit?scope=repository&repositoryId=${repository.id}`)
    },
  )

  it("returns to sign-in without private navigation when a background permission check expires", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
    }
    const permission = deferResponse()
    function expired() {
      return Response.json({ error: "Sign in to continue." }, { status: 401 })
    }
    let signedOut = false
    await renderApplication(`/repositories/${repository.id}`, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...workspaceApi([repository], {
        respondToSession: () => (signedOut ? expired() : undefined),
        async respondToWorkspace(request, workspace) {
          if (new URL(request.url).searchParams.get("view") === "navigation") {
            return signedOut
              ? expired()
              : Response.json({ ...workspace, repositoryPermissionsAvailable: true })
          }
          await permission.pending
          signedOut = true
          return expired()
        },
      }),
      galleryApi(repository),
    ])
    expect(await selectedRepository(repository.nameWithOwner)).toBeVisible()

    await act(() => {
      permission.release()
      return permission.pending
    })

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible(),
    )
    expect(
      screen.queryByRole("button", { name: "Account menu for @octocat" }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Prototypes" })).not.toBeInTheDocument()
  })

  it.each(["viewer", "Hub role", "selected repository"] as const)(
    "reads authoritative navigation when the permission result disagrees about the %s",
    async (changed) => {
      const repository = {
        id: "11111111-1111-4111-8111-111111111111",
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        capabilities: { reviewPrototypes: true, manageSharing: false },
      }
      const next = {
        ...repository,
        id: "22222222-2222-4222-8222-222222222222",
        nameWithOwner: "team/beta",
      }
      const navigationReads = vi.fn()
      let checkedPermissions = false
      await renderApplication(`/welcome?repositoryId=${repository.id}`, [
        ...workspaceApi([repository], {
          respondToWorkspace(request, workspace) {
            const change = {
              ...workspace,
              viewer:
                changed === "viewer"
                  ? {
                      ...workspace.viewer,
                      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                      login: "mona",
                    }
                  : workspace.viewer,
              capabilities: {
                ...workspace.capabilities,
                administerHub: changed !== "Hub role",
              },
            }
            if (new URL(request.url).searchParams.get("view") === "navigation") {
              navigationReads()
              return Response.json(
                checkedPermissions
                  ? { ...change, repositories: [next] }
                  : { ...workspace, repositoryPermissionsAvailable: true },
              )
            }
            checkedPermissions = true
            return Response.json({
              ...change,
              repositories: changed === "selected repository" ? [] : workspace.repositories,
            })
          },
        }),
      ])

      expect(await selectedRepository(next.nameWithOwner)).toBeVisible()
      expect(navigationReads).toHaveBeenCalledTimes(2)
    },
  )

  it("keeps one collapsed navigation across signed-in pages and a page error", async () => {
    const first = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const selected = {
      ...first,
      id: "22222222-2222-4222-8222-222222222222",
      nameWithOwner: "team/beta",
    }
    const galleryPath = `/repositories/${selected.id}`
    const templatePath = `${galleryPath}/templates/default`
    const prototypeId = "33333333-3333-4333-8333-333333333333"
    const prototypePath = `${galleryPath}/prototypes/${prototypeId}`
    const notification = unreadMention(selected, prototypeId)
    const realtime = new URL("/api/realtime", window.location.href)
    realtime.protocol = realtime.protocol === "https:" ? "wss:" : "ws:"
    const permission = deferResponse()
    const selectedPermissionReads = vi.fn()
    const auditScopes: string[] = []
    function audit(scope: string) {
      auditScopes.push(scope)
      return Response.json({
        records: [
          {
            id: "33333333-3333-4333-8333-333333333333",
            occurredAt: "2026-11-20T12:00:00.000Z",
            action: `${scope}.setting.changed`,
            outcome: null,
            actor: null,
            context: {},
          },
        ],
        nextCursor: null,
      })
    }

    stubHubSocket(realtime)
    const router = await renderApplication("/repositories", [
      ...workspaceApi([first, selected], {
        reviewInboxAvailable: true,
        async respondToWorkspace(request, workspace) {
          const query = new URL(request.url).searchParams
          if (query.get("view") === "navigation") {
            return Response.json({
              ...workspace,
              repositoryPermissionsAvailable: true,
              inboxHasUnread: true,
            })
          }
          if (query.get("repositoryId") !== selected.id) return Response.json(workspace)
          selectedPermissionReads()
          await permission.pending
          return Response.json({
            ...workspace,
            repositories: workspace.repositories.map((repository) =>
              repository.id === selected.id
                ? {
                    ...repository,
                    capabilities: {
                      ...repository.capabilities,
                      administerRepository: true,
                      manageAnalytics: true,
                    },
                  }
                : repository,
            ),
          })
        },
      }),
      galleryApi(first),
      galleryApi(selected),
      json(`/api${templatePath}`, {
        repository: selected,
        template: {
          id: "default",
          name: "Default",
          description: "Start from a blank prototype.",
          route: "/",
          previewUrl: null,
          screenshotUrl: null,
          buildNumber: null,
        },
        canCreate: true,
      }),
      json(`/api${prototypePath}`, {
        repository: selected,
        prototype: {
          id: prototypeId,
          repositoryId: selected.id,
          name: "Landing page",
          branchName: "prototype/landing-page",
          description: null,
          authorLogin: "mona",
          canEdit: false,
          builds: [],
        },
        selectedBuild: null,
        showPrototypeInfo: false,
      }),
      json(`/api${prototypePath}/review-comments`, {
        comments: [],
        nextCursor: null,
        hasMore: false,
      }),
      json("/api/session-revocation", {
        status: {
          activeSessionCount: 3,
          pendingAuthenticationCount: 0,
          pendingSensitiveAuthorizationCount: 0,
          revision: 1,
        },
      }),
      json("/api/administrators", { administrators: [], nextCursor: null }),
      json("/api/copilot-connection", {
        configured: true,
        connected: false,
        savedConnection: false,
        connectedBy: null,
        refusedAt: null,
        verifiedAt: null,
      }),
      http.get(`${window.location.origin}/api/security-audits`, () => audit("hub")),
      http.get(`${window.location.origin}/api${galleryPath}/security-audit`, () =>
        audit("repository"),
      ),
      json("/api/notifications/inbox", {
        notifications: [notification],
        nextBefore: null,
        unreadCount: 1,
      }),
      json("/api/canvas/connections", { viewerId: workspaceViewerId, connections: [] }),
      http.get(`${window.location.origin}/api${galleryPath}/analytics`, () =>
        Response.json({ error: "Repository analytics is unavailable." }, { status: 403 }),
      ),
    ])

    fireEvent.click(await selectedRepository(first.nameWithOwner))
    fireEvent.click(await screen.findByRole("menuitem", { name: selected.nameWithOwner }))
    const pickerName = `Choose repository. ${selected.nameWithOwner} selected`
    expect(await selectedRepository(selected.nameWithOwner)).toBeVisible()
    await waitFor(() => expect(selectedPermissionReads).toHaveBeenCalledOnce())
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))
    const navigation = screen.getByRole("navigation", { name: "Repository navigation" })
    const galleryDestinations = sidebarDestinations()

    function expectRetainedNavigation(destination: string) {
      expect
        .soft(
          {
            sameNavigation: screen
              .queryAllByRole("navigation", { name: /^(Repository|Hub) navigation$/ })
              .map((current) => current === navigation),
            collapsed:
              screen.queryByRole("button", { name: "Expand sidebar", expanded: false }) !== null,
            selectedRepository: screen.queryByRole("button", { name: pickerName }) !== null,
            inboxDot: screen.queryByRole("link", { name: "Inbox, unread notifications" }) !== null,
          },
          `Retained navigation on ${destination}`,
        )
        .toEqual({
          sameNavigation: [true],
          collapsed: true,
          selectedRepository: true,
          inboxDot: true,
        })
    }

    // Settings sections open from the section list, which the narrow test viewport shows alone.
    async function settingsSection(name: string | RegExp) {
      fireEvent.click(
        screen.queryByRole("link", { name: "All settings" }) ??
          screen.getByRole("link", { name: "Settings" }),
      )
      const sections = await screen.findByRole("navigation", { name: "Settings sections" })
      return within(sections).getByRole<HTMLAnchorElement>("link", { name })
    }

    for (const [label, pathname, heading, inSettings] of [
      [/^Inbox\b/, "/notifications", "Inbox", false],
      ["Welcome", "/welcome", "Getting started with Replica", false],
      ["End all Hub sessions", "/settings/sessions", "End all Hub sessions", true],
      ["Hub administrators", "/settings/administrators", "Hub administrators", true],
      ["Copilot connection", "/settings/copilot", "Copilot", true],
      ["Security audit, opens a full page", "/settings/audit", "Security audit", true],
    ] as const) {
      const link = inSettings
        ? await settingsSection(label)
        : screen.getByRole<HTMLAnchorElement>("link", { name: label })
      const target = new URL(link.href)
      expect(target.pathname).toBe(pathname)
      expect(target.searchParams.get("repositoryId")).toBe(selected.id)
      if (pathname === "/settings/audit") expect(target.searchParams.get("scope")).toBe("hub")

      fireEvent.click(link)
      expect(await screen.findByRole("heading", { name: heading })).toBeVisible()
      expect(router.state.location.pathname + router.state.location.search).toBe(
        target.pathname + target.search,
      )
      expectRetainedNavigation(pathname)
      expect(sidebarDestinations()).toEqual(galleryDestinations)
    }
    expect(screen.queryByRole("link", { name: "All settings" })).not.toBeInTheDocument()
    expect(await screen.findByText("hub.setting.changed")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Audit scope" }))
    expect(screen.getByRole("menuitem", { name: "Hub" })).toHaveAttribute("aria-current", "page")
    expect(screen.queryByRole("menuitem", { name: selected.nameWithOwner })).not.toBeInTheDocument()

    await act(() => {
      permission.release()
      return permission.pending
    })
    expect(await screen.findByRole("link", { name: "Analytics" })).toBeVisible()
    const repositoryScope = await screen.findByRole("menuitem", { name: selected.nameWithOwner })
    fireEvent.click(repositoryScope)
    expect(await screen.findByText("repository.setting.changed")).toBeVisible()
    expect(auditScopes).toEqual(["hub", "repository"])
    expectRetainedNavigation("repository audit")

    expect
      .soft(await settingsSection("Security audit, opens a full page"))
      .toHaveAttribute("href", `/settings/audit?scope=hub&repositoryId=${selected.id}`)
    fireEvent.click(await settingsSection("Canvas connections"))
    expect(await screen.findByRole("heading", { name: "Canvas connections" })).toBeVisible()
    expect(router.state.location.pathname + router.state.location.search).toBe(
      `/canvas/connections?repositoryId=${selected.id}`,
    )
    expectRetainedNavigation("Canvas connections")

    await act(() => router.navigate(templatePath))
    expect(await screen.findByRole("heading", { name: "Default" })).toBeVisible()
    expectRetainedNavigation("template browsing")

    await act(() => router.navigate(prototypePath))
    expect(await screen.findByRole("heading", { name: "Landing page" })).toBeVisible()
    expectRetainedNavigation("prototype review")

    await act(() => router.navigate(`${galleryPath}/analytics`))
    expect(await screen.findByText("Repository analytics is unavailable.")).toBeVisible()
    expectRetainedNavigation("a failed repository tool")
    expect(selectedPermissionReads).toHaveBeenCalledOnce()

    await act(() => router.navigate("/settings/copilot"))
    expect(await selectedRepository(first.nameWithOwner)).toBeVisible()
    expect(screen.getByRole("link", { name: "Prototypes" })).toHaveAttribute(
      "href",
      `/repositories/${first.id}`,
    )
  }, 15_000)

  it.each([
    ["no readable repository", "No repository selected", false],
    ["repository navigation unavailable", "Repository navigation unavailable", true],
  ] as const)(
    "opens Hub administrators with %s without a full workspace read",
    async (_state, picker, unavailable) => {
      const workspaceViews: (string | null)[] = []
      await renderApplication("/settings/administrators", [
        ...workspaceApi([], {
          respondToWorkspace(request, workspace) {
            const view = new URL(request.url).searchParams.get("view")
            workspaceViews.push(view)
            if (unavailable) {
              return Response.json({ error: "Repository navigation failed." }, { status: 503 })
            }
            return Response.json({ ...workspace, repositoryPermissionsAvailable: true })
          },
        }),
        json("/api/administrators", { administrators: [], nextCursor: null }),
      ])

      expect(await screen.findByRole("heading", { name: "Hub administrators" })).toBeVisible()
      expect(screen.getByRole("button", { name: picker })).toBeDisabled()
      expect(screen.getByRole("link", { name: "Prototypes" })).toHaveAttribute(
        "href",
        "/repositories",
      )
      expect(workspaceViews).toEqual(["navigation"])
    },
  )

  it("renders branch settings when repository navigation is unavailable", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, administerRepository: true },
    }
    await renderApplication(`/settings/branches?repositoryId=${repository.id}`, [
      ...workspaceApi([repository], {
        respondToWorkspace: () =>
          Response.json({ error: "Repository navigation failed." }, { status: 503 }),
      }),
      json(`/api/repositories/${repository.id}/branch-exclusions`, {
        repository: {
          id: repository.id,
          nameWithOwner: repository.nameWithOwner,
          defaultBranch: repository.defaultBranch,
        },
        prefixes: ["fix/"],
        revision: "a".repeat(64),
        configText: '{"version":1,"hub":{"excludedBranches":["fix/"]}}',
        permissions: { state: "available", detail: "Write access is available." },
        workflow: { state: "unknown", detail: "Workflow support is not verified." },
      }),
    ])

    expect(await screen.findByRole("heading", { name: "Branch exclusions" })).toBeVisible()
    expect(screen.getByText("fix/")).toBeVisible()
    expect(screen.getByRole("button", { name: "Repository navigation unavailable" })).toBeDisabled()
  })

  it("resets the collapsed navigation and Inbox dot when a new viewer has no snapshot", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const galleryPath = `/repositories/${repository.id}`
    let changedViewer = false
    await renderApplication(galleryPath, [
      ...workspaceApi([repository], {
        reviewInboxAvailable: true,
        respondToWorkspace(_request, workspace) {
          return Response.json(
            changedViewer
              ? {
                  ...workspace,
                  viewer: {
                    ...workspace.viewer,
                    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                    login: "mona",
                  },
                }
              : { ...workspace, inboxHasUnread: true },
          )
        },
      }),
      galleryApi(repository),
      json(`/api${galleryPath}/templates`, { repository, templates: [], canCreate: true }),
    ])
    expect(screen.getByRole("link", { name: "Inbox, unread notifications" })).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))

    changedViewer = true
    fireEvent.click(screen.getByRole("link", { name: "Create" }))

    expect(await screen.findByRole("heading", { name: "What should we create?" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Account menu for @mona" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeVisible()
    expect(screen.getByRole("link", { name: "Inbox" })).toBeVisible()
  })

  it.each(["workspace", "connections"] as const)(
    "hides mismatched Canvas connections and allows retry when the %s response arrives last",
    async (lastRead) => {
      const viewerId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
      const mismatchedRepository = "team/palette"
      const currentRepository = "team/garden"
      const firstResponse = deferResponse()
      const lastResponse = deferResponse()
      const firstPath = lastRead === "workspace" ? "/api/canvas/connections" : "/api/workspace"
      let enteringConnections = false
      let retrying = false
      const router = await renderApplication(
        "/repositories",
        [
          ...workspaceApi([], {
            async respondToWorkspace(_request, workspace) {
              if (enteringConnections && lastRead === "workspace") await lastResponse.pending
              return Response.json(
                retrying
                  ? { ...workspace, viewer: { ...workspace.viewer, id: viewerId, login: "mona" } }
                  : workspace,
              )
            },
          }),
          http.get(`${window.location.origin}/api/canvas/connections`, async () => {
            if (lastRead === "connections") await lastResponse.pending
            return Response.json({
              viewerId,
              connections: [
                {
                  id: retrying ? 2 : 1,
                  repository: retrying ? currentRepository : mismatchedRepository,
                  expiresAt: "2026-11-30T12:00:00Z",
                  inactiveAt: null,
                },
              ],
            })
          }),
        ],
        (request) => {
          if (enteringConnections && new URL(request.url).pathname === firstPath) {
            firstResponse.release()
          }
        },
      )

      enteringConnections = true
      await act(async () => {
        const navigation = router.navigate("/canvas/connections")
        await firstResponse.pending
        lastResponse.release()
        await navigation
      })

      expect(screen.queryByText(mismatchedRepository)).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument()
      const retry = within(screen.getByRole("alert")).getByRole("button", { name: "Try again" })
      retrying = true
      fireEvent.click(retry)

      expect(await screen.findByText(currentRepository)).toBeVisible()
      expect(screen.getByRole("button", { name: "Revoke" })).toBeVisible()
      expect(screen.queryByText(mismatchedRepository)).not.toBeInTheDocument()
    },
  )

  it("signs in on the same page when a page's data finds the session ended", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const path = `/repositories/${repository.id}/new?template=default`
    let signedOut = false
    function expired() {
      return Response.json({ error: "Sign in to continue." }, { status: 401 })
    }
    const router = await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...workspaceApi([repository], {
        respondToSession: () => (signedOut ? expired() : undefined),
        respondToWorkspace: (_request, workspace) =>
          signedOut ? expired() : Response.json(workspace),
      }),
      http.get(`${window.location.origin}/api/repositories/${repository.id}/templates`, () => {
        signedOut = true
        return expired()
      }),
    ])

    const signIn = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Sign in with GitHub",
    })
    expect(new FormData(signIn.form ?? undefined).get("return_to")).toBe(path)
    expect(router.state.location.pathname + router.state.location.search).toBe(path)
    expect(screen.queryByRole("link", { name: "Prototypes" })).not.toBeInTheDocument()
  })

  it("explains a page's sign-in error without reloading forever when the session is still active", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const templateReads = vi.fn(() =>
      Response.json({ error: "Sign in to continue." }, { status: 401 }),
    )
    await renderApplication(`/repositories/${repository.id}/new`, [
      ...workspaceApi([repository]),
      http.get(
        `${window.location.origin}/api/repositories/${repository.id}/templates`,
        templateReads,
      ),
    ])

    expect(await screen.findByRole("heading", { name: "Sign-in needed" })).toBeVisible()
    expect(templateReads).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403])(
    "keeps a page's unrecognized HTTP %i visible as an API error instead of a Hub decision",
    async (status) => {
      const repository = {
        id: "11111111-1111-4111-8111-111111111111",
        nameWithOwner: "team/alpha",
        defaultBranch: "main",
        capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
      }
      await renderApplication(`/repositories/${repository.id}/new`, [
        ...workspaceApi([repository]),
        http.get(
          `${window.location.origin}/api/repositories/${repository.id}/templates`,
          () => new Response("<html>Proxy error</html>", { status }),
        ),
      ])

      expect(await screen.findByRole("heading", { name: "Unexpected API response" })).toBeVisible()
      expect(screen.queryByRole("heading", { name: "Sign-in needed" })).not.toBeInTheDocument()
      expect(screen.queryByRole("heading", { name: "Access denied" })).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Sign in with GitHub" })).not.toBeInTheDocument()
    },
  )

  it("opens the requested page when another tab signed in before sign-in loaded", async () => {
    const path = "/repositories/2001/new?template=default"
    let signedIn = false
    function expired() {
      return Response.json({ error: "Sign in to continue." }, { status: 401 })
    }
    const repository = {
      id: "2001",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: { reviewPrototypes: true, manageSharing: false, browseTemplates: true },
    }
    const router = await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...workspaceApi([repository], {
        // Another tab finishes signing in before this page's sign-in checks the session.
        respondToSession() {
          signedIn = true
          return undefined
        },
        respondToWorkspace: (_request, workspace) =>
          signedIn ? Response.json(workspace) : expired(),
      }),
      json(`/api/repositories/${repository.id}/templates`, {
        repository,
        templates: [],
        canCreate: true,
      }),
    ])

    expect(await screen.findByRole("heading", { name: "What should we create?" })).toBeVisible()
    expect(router.state.location.pathname + router.state.location.search).toBe(path)
    expect(
      screen.queryByRole("heading", { name: "Signed in to Replica Hub" }),
    ).not.toBeInTheDocument()
  })

  it("keeps the Canvas connections return destination on a signed-out deep link", async () => {
    const path = "/canvas/connections?repositoryId=22222222-2222-4222-8222-222222222222"
    const router = await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...["/api/auth/session", "/api/canvas/connections", "/api/workspace"].map((endpoint) =>
        http.get(`${window.location.origin}${endpoint}`, () =>
          Response.json({ error: "Sign in to continue." }, { status: 401 }),
        ),
      ),
    ])

    const signIn = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Sign in with GitHub",
    })
    expect(signIn.form).toHaveAttribute("action", "/api/auth/github/start")
    expect(new FormData(signIn.form ?? undefined).get("return_to")).toBe(path)
    expect(router.state.location.pathname + router.state.location.search).toBe(path)
    expect(screen.queryByRole("link", { name: "Prototypes" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "All settings" })).not.toBeInTheDocument()
  })

  it("signs in on a signed-out Create link and returns to it with its query", async () => {
    const path = "/repositories/2001/new?template=default&brief=hello%20world"
    const router = await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...["/api/auth/session", "/api/workspace", "/api/repositories/2001/templates"].map(
        (endpoint) =>
          http.get(`${window.location.origin}${endpoint}`, () =>
            Response.json({ error: "Sign in to continue." }, { status: 401 }),
          ),
      ),
    ])

    const signIn = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Sign in with GitHub",
    })
    expect(new FormData(signIn.form ?? undefined).get("return_to")).toBe(path)
    expect(router.state.location.pathname + router.state.location.search).toBe(path)
    expect(screen.getByText("Sign in with an active Replica Hub membership.")).toBeInTheDocument()
  })

  it("signs in without a return destination when the requested address is too long", async () => {
    const path = `/repositories/2001/new?brief=${"a".repeat(1_024)}`
    await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...["/api/auth/session", "/api/workspace", "/api/repositories/2001/templates"].map(
        (endpoint) =>
          http.get(`${window.location.origin}${endpoint}`, () =>
            Response.json({ error: "Sign in to continue." }, { status: 401 }),
          ),
      ),
    ])

    const signIn = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Sign in with GitHub",
    })
    expect(new FormData(signIn.form ?? undefined).has("return_to")).toBe(false)
  })

  it("returns to an agent's approval request after sign-in", async () => {
    const path = "/agents/approve/7c9e6679-7425-40de-944b-e07fc1f90ae7"
    await renderApplication(path, [
      json("/api/auth/providers", { providers: ["github"] }),
      ...[
        "/api/auth/session",
        "/api/agent-connections/authorizations/7c9e6679-7425-40de-944b-e07fc1f90ae7",
      ].map((endpoint) =>
        http.get(`${window.location.origin}${endpoint}`, () =>
          Response.json({ error: "Sign in to continue." }, { status: 401 }),
        ),
      ),
    ])

    const signIn = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Sign in with GitHub",
    })
    expect(new FormData(signIn.form ?? undefined).get("return_to")).toBe(path)
  })

  it("shows a disabled picker and Prototypes without Create on a repository-free landing", async () => {
    await renderApplication("/repositories", workspaceApi([]))

    expect(await screen.findByRole("heading", { name: "No repositories available" })).toBeVisible()
    const picker = screen.getByRole("button", { name: "No repository selected" })
    expect(picker).toBeVisible()
    expect(picker.matches(':disabled, [aria-disabled="true"]')).toBe(true)
    expect(screen.getByRole("link", { name: "Prototypes" })).toBeVisible()
    expect(screen.queryByRole("link", { name: "Repositories" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Create" })).not.toBeInTheDocument()
  })

  it("shows the default Welcome video and opens Create for an eligible local repository", async () => {
    vi.stubEnv("VITE_WELCOME_VIDEO_URL", "")
    vi.stubEnv("VITE_WELCOME_VIDEO_POSTER_URL", "")
    const repository = {
      id: "33333333-3333-4333-8333-333333333333",
      nameWithOwner: "local/prototype",
      defaultBranch: "main",
      capabilities: {
        reviewPrototypes: true,
        manageSharing: false,
        browseTemplates: true,
        local: true,
      },
    }
    const createPath = `/repositories/${repository.id}/new`
    const router = await renderApplication("/welcome", [
      ...workspaceApi([repository], { provider: "local" }),
      json(`/api/repositories/${repository.id}/templates`, {
        repository,
        templates: [
          {
            id: "default",
            name: "Default",
            description: "Start from a blank prototype.",
            route: "/",
            previewUrl: null,
            screenshotUrl: null,
            buildNumber: null,
          },
        ],
        canCreate: true,
        submissionMode: "copy",
      }),
    ])

    expect(screen.getByLabelText("Learn how Replica works")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/J2Z28CwIfsA",
    )
    expect(screen.getByRole("link", { name: "Watch on YouTube" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=J2Z28CwIfsA",
    )
    fireEvent.click(screen.getByRole("link", { name: "Create prototype" }))
    expect(await screen.findByRole("heading", { name: "What should we create?" })).toBeVisible()
    expect(router.state.location.pathname).toBe(createPath)
  })
})
