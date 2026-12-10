import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "./fixtures/authenticated-workspace"
import { previewHandlers } from "./fixtures/preview-handlers"
import { previewRecords } from "./fixtures/preview-records"
import { renderHubFlow } from "./fixtures/render-hub-flow"

function detailLinks(results: HTMLElement, repositoryId: string) {
  return [...results.querySelectorAll<HTMLAnchorElement>("a[href]")].filter((link) =>
    new URL(link.href).pathname.startsWith(`/repositories/${repositoryId}/prototypes/`),
  )
}

function githubAuthorPaths(results: HTMLElement) {
  return [...results.querySelectorAll<HTMLAnchorElement>("a[href]")]
    .map((link) => new URL(link.href))
    .filter((url) => url.hostname === "github.com")
    .map((url) => url.pathname)
}

describe("real prototype index", () => {
  it.each(["github", "entra"])(
    "starts and copies Default and selected-template sessions for a visible %s member without write capabilities",
    async (provider) => {
      const repositoryId = "11111111-1111-4111-8111-111111111111"
      const repository = {
        id: repositoryId,
        nameWithOwner: "team/design",
        defaultBranch: "main",
        capabilities: {
          browseTemplates: true,
          reviewPrototypes: false,
          manageSharing: false,
          managePrototypeListings: false,
        },
      }
      const userId = "44444444-4444-4444-8444-444444444444"
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
      const permissionChecks = vi.fn()
      const templateRoute = "/settings?tab=profile#details"
      const api = stubHubFetch(
        http.get(`${window.location.origin}/api/auth/session`, () =>
          Response.json({
            authenticated: true,
            membershipId: "55555555-5555-4555-8555-555555555555",
            userId,
            provider,
            login: "member",
            name: "Member",
            role: "MEMBER",
          }),
        ),
        http.get(`${window.location.origin}/api/workspace`, () =>
          Response.json({
            viewer: { id: userId, provider, login: "member", name: "Member", avatarUrl: null },
            capabilities: {
              createPrototypes: false,
              reviewPrototypes: false,
              manageSharing: false,
              administerHub: false,
            },
            repositories: [repository],
          }),
        ),
        http.get(`${window.location.origin}/api/repositories/${repositoryId}/templates`, () =>
          Response.json({
            repository,
            canCreate: true,
            submissionMode: "copilot",
            templates: [
              {
                id: "default",
                name: "Default",
                description: "Start at home.",
                route: "/",
                previewUrl: null,
                screenshotUrl: null,
                buildNumber: null,
              },
              {
                id: "settings",
                name: "Settings",
                description: "Manage settings.",
                route: templateRoute,
                previewUrl: null,
                screenshotUrl: null,
                buildNumber: 1,
              },
            ],
          }),
        ),
        http.get(
          `${window.location.origin}/api/repositories/${repositoryId}/create/permission`,
          () => {
            permissionChecks()
            return Response.json({ canCreate: true })
          },
        ),
      )
      const router = await renderHubFlow(api, `/repositories/${repositoryId}/new`)
      const brief = "Make settings easier to use"
      fireEvent.change(await screen.findByRole("textbox", { name: "What should we create?" }), {
        target: { value: brief },
      })

      for (const selected of [false, true]) {
        if (selected) {
          fireEvent.click(screen.getByRole("button", { name: "Template: Default" }))
          fireEvent.click(screen.getByRole("option", { name: `Settings ${templateRoute}` }))
        }
        fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))
        const dialog = await screen.findByRole("dialog", { name: "Continue in Copilot app" })
        const openApp = within(dialog).getByRole<HTMLAnchorElement>("link", {
          name: "Open Copilot App",
        })
        const launch = new URL(openApp.href)
        expect(launch.origin + launch.pathname).toBe("https://github.com/copilot/app/launch")
        const session = new URL(launch.searchParams.get("open")!)
        expect(session.searchParams.get("repo")).toBe(repository.nameWithOwner)
        const prompt = session.searchParams.get("prompt")!
        expect(prompt).toContain(brief)
        if (selected) {
          expect(prompt).toContain(encodeURIComponent(templateRoute))
          expect(prompt).toContain("startPage")
        } else {
          expect(prompt).not.toContain("TEMPLATE_ROUTE_DATA")
        }
        const open = vi.fn((event: MouseEvent) => event.preventDefault())
        openApp.addEventListener("click", open, { once: true })
        fireEvent.click(openApp)
        expect(open).toHaveBeenCalledOnce()
        fireEvent.click(within(dialog).getByRole("button", { name: "Copy prompt" }))
        await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(prompt))
        fireEvent.click(within(dialog).getByRole("button", { name: "Close Copilot app dialog" }))
      }
      expect(permissionChecks).toHaveBeenCalledTimes(2)
      api.use(
        http.get(
          `${window.location.origin}/api/repositories/${repositoryId}/create/permission`,
          () => Response.json({ error: "Repository not found." }, { status: 404 }),
        ),
      )
      writeText.mockClear()

      fireEvent.click(screen.getByRole("button", { name: "Create prototype" }))

      expect(await screen.findByRole("alert")).toBeVisible()
      expect(screen.getByRole("textbox", { name: "What should we create?" })).toHaveValue(brief)
      expect(screen.queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument()
      expect(screen.queryByRole("link", { name: "Open Copilot App" })).not.toBeInTheDocument()
      expect(writeText).not.toHaveBeenCalled()
      expect(api.requests.filter(({ method }) => method !== "GET")).toEqual([])
      expect(router.state.location.pathname).toBe(`/repositories/${repositoryId}/new`)
    },
  )

  it("opens prototype details from the real index after sign-in", async () => {
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const prototypeId = "22222222-2222-4222-8222-222222222222"
    const unknownPrototypeId = "33333333-3333-4333-8333-333333333333"
    const entraPrototypeId = "88888888-8888-4888-8888-888888888888"
    const fallbackPrototypeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    const unknownProviderPrototypeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    const userId = "44444444-4444-4444-8444-444444444444"
    const authorId = "77777777-7777-4777-8777-777777777777"
    const entraAuthorId = "99999999-9999-4999-8999-999999999999"
    const repository = { id: repositoryId, nameWithOwner: "team/design", defaultBranch: "main" }
    const viewer = {
      id: userId,
      provider: "entra",
      login: "member",
      name: "Member",
      avatarUrl: null,
    }
    const capabilities = {
      createPrototypes: false,
      reviewPrototypes: false,
      manageSharing: false,
      administerHub: false,
    }
    const successfulBuild = {
      number: 1,
      repositoryId,
      prototypeId,
      state: "successful",
      commitSha: null,
      commitAuthorProvider: "github",
      commitAuthorIssuer: "https://github.com",
      commitAuthorProviderUserId: "mona-id",
      commitAuthorLogin: null,
      commitAuthorName: null,
      commitAuthorAvatarUrl: null,
      createdAt: "2026-11-10T12:00:00.000Z",
      startedAt: null,
      finishedAt: null,
      previewUrl: null,
      desktopScreenshotUrl: null,
      narrowScreenshotUrl: null,
      failureSummary: null,
    }
    let signedIn = false
    const api = stubHubFetch(
      http.get(`${window.location.origin}/api/auth/providers`, () =>
        Response.json({ providers: ["github", "entra"] }),
      ),
      http.get(`${window.location.origin}/api/auth/session`, () =>
        signedIn
          ? Response.json({
              authenticated: true,
              membershipId: "55555555-5555-4555-8555-555555555555",
              userId,
              provider: "entra",
              login: viewer.login,
              name: viewer.name,
              role: "MEMBER",
            })
          : Response.json({ authenticated: false }, { status: 401 }),
      ),
      http.get(`${window.location.origin}/api/workspace`, () =>
        signedIn
          ? Response.json({
              viewer,
              capabilities,
              repositories: [
                repository,
                {
                  id: "66666666-6666-4666-8666-666666666666",
                  nameWithOwner: "team/another",
                  defaultBranch: "main",
                },
              ],
            })
          : Response.json({ error: "Sign in to continue." }, { status: 401 }),
      ),
      http.get(`${window.location.origin}/api/repositories/${repositoryId}`, () =>
        signedIn
          ? Response.json({
              repository,
              prototypes: [
                {
                  id: prototypeId,
                  repositoryId,
                  name: "Welcome flow",
                  branchName: "prototype/welcome",
                  description: "A welcoming start.",
                  authorId,
                  authorLogin: "mona",
                  canEdit: false,
                  latestBuild: { number: 1, state: "queued" },
                  builds: [],
                },
                {
                  id: unknownPrototypeId,
                  repositoryId,
                  name: "Unattributed flow",
                  branchName: "prototype/unattributed",
                  description: null,
                  authorId: null,
                  authorLogin: null,
                  canEdit: false,
                  latestBuild: { number: 2, state: "successful" },
                  builds: [],
                },
                {
                  id: entraPrototypeId,
                  repositoryId,
                  name: "Design flow",
                  branchName: "prototype/design",
                  description: null,
                  authorId: entraAuthorId,
                  authorLogin: "mona@example.test",
                  canEdit: false,
                  latestBuild: null,
                  builds: [],
                },
              ],
              pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: 3 },
              authors: [
                {
                  id: authorId,
                  provider: "github",
                  login: "mona",
                  name: "Mona",
                  avatarUrl: null,
                },
                {
                  id: entraAuthorId,
                  provider: "entra",
                  login: "mona@example.test",
                  name: "Mona",
                  avatarUrl: null,
                },
              ],
            })
          : Response.json({ error: "Sign in to continue." }, { status: 401 }),
      ),
      http.get(
        `${window.location.origin}/api/repositories/${repositoryId}/prototypes/${prototypeId}`,
        ({ request }) => {
          const selectedBuild =
            new URL(request.url).searchParams.get("build") === "3"
              ? { ...successfulBuild, number: 3 }
              : successfulBuild
          return Response.json({
            repository,
            prototype: {
              id: prototypeId,
              repositoryId,
              name: "Welcome flow",
              branchName: "prototype/welcome",
              description: "A welcoming start.",
              authorProvider: "github",
              authorLogin: "mona",
              authorName: "Mona",
              canEdit: false,
              latestBuild: { number: 4, state: "running" },
              builds: [
                successfulBuild,
                { ...successfulBuild, number: 2, state: "failed" },
                { ...successfulBuild, number: 3 },
                { ...successfulBuild, number: 4, state: "running" },
              ],
            },
            selectedBuild,
            showPrototypeInfo: false,
          })
        },
      ),
      http.get(
        `${window.location.origin}/api/repositories/${repositoryId}/prototypes/:prototypeId`,
        ({ params }) => {
          const authors: Record<
            string,
            { authorProvider: string | null; authorLogin: string | null; authorName: string | null }
          > = {
            [entraPrototypeId]: {
              authorProvider: "entra",
              authorLogin: "mona@example.test",
              authorName: "Mona",
            },
            [fallbackPrototypeId]: {
              authorProvider: "entra",
              authorLogin: "sam@example.test",
              authorName: null,
            },
            [unknownProviderPrototypeId]: {
              authorProvider: null,
              authorLogin: "legacy-author",
              authorName: null,
            },
            [unknownPrototypeId]: { authorProvider: null, authorLogin: null, authorName: null },
          }
          const author = authors[String(params.prototypeId)]
          if (!author) return new Response(null, { status: 404 })
          return Response.json({
            repository,
            prototype: {
              id: params.prototypeId,
              repositoryId,
              name: "Design",
              branchName: "prototype/design",
              description: null,
              ...author,
              canEdit: false,
              latestBuild: null,
              builds: [],
            },
            selectedBuild: null,
            showPrototypeInfo: false,
          })
        },
      ),
      http.get(
        `${window.location.origin}/api/repositories/${repositoryId}/prototypes/:prototypeId/review-comments`,
        () => new Response(null, { status: 404 }),
      ),
    )
    function requests() {
      return api.requests.map(({ url }) => new URL(url).pathname)
    }
    function searches() {
      return api.requests.map(({ url }) => {
        const { pathname, search } = new URL(url)
        return `${pathname}${search}`
      })
    }
    const router = await renderHubFlow(api, "/")
    expect(
      await screen.findByRole("button", { name: "Sign in with Microsoft Entra" }),
    ).toBeInTheDocument()
    expect(requests()).not.toContain("/api/workspace")
    expect(requests()).not.toContain(`/api/repositories/${repositoryId}`)

    signedIn = true
    await act(async () => {
      await router.navigate("/repositories")
    })

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/repositories/${repositoryId}`),
    )
    const results = await screen.findByRole("region", { name: "Prototypes" })
    expect(within(results).getByText("Welcome flow")).toBeVisible()
    expect(within(results).getByText("Unattributed flow")).toBeVisible()
    expect(within(results).getByText("Unknown author").closest("a")).toBeNull()
    expect(within(results).getByText("By Mona").closest("a")).toBeNull()
    expect(detailLinks(results, repositoryId)).toHaveLength(3)
    expect(githubAuthorPaths(results)).toContain("/mona")
    expect(githubAuthorPaths(results).every((path) => path === "/mona")).toBe(true)
    expect(screen.getByRole("button", { name: "User: All users" })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /build prototype/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /build prototype/i })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /edit prototype listings/i })).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /edit prototype listings/i }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Gallery view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(requests()).not.toContain("/api/session")

    await router.settle(() => fireEvent.click(screen.getByRole("button", { name: "List view" })))
    expect(screen.getByRole("button", { name: "List view" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    const listResults = await screen.findByRole("region", { name: "Prototypes" })
    expect(within(listResults).getByText("Welcome flow")).toBeVisible()
    expect(within(listResults).getByText("Unattributed flow")).toBeVisible()
    expect(within(listResults).getByText("Unknown author").closest("a")).toBeNull()
    expect(within(listResults).getByText("Mona").closest("a")).toBeNull()
    expect(detailLinks(listResults, repositoryId)).toHaveLength(3)
    expect(githubAuthorPaths(listResults)).toContain("/mona")
    expect(githubAuthorPaths(listResults).every((path) => path === "/mona")).toBe(true)
    expect(within(listResults).getByRole("columnheader", { name: "Build" })).toBeVisible()
    expect(within(listResults).getByText("Queued")).toBeVisible()
    expect(within(listResults).getByText("passing")).toBeVisible()
    expect(within(listResults).getByText("No Build yet")).toBeVisible()

    const search = screen.getByRole("searchbox", { name: "Search prototypes" })
    fireEvent.change(search, { target: { value: " welcome " } })
    fireEvent.keyDown(search, { key: "Enter" })
    await waitFor(() => expect(searches()).toContain(`/api/repositories/${repositoryId}?q=welcome`))
    await waitFor(() => {
      expect(new URLSearchParams(router.state.location.search).get("q")).toBe("welcome")
      expect(router.state.navigation.state).toBe("idle")
    })

    expect(screen.getByRole("button", { name: "Collapse sidebar", expanded: true })).toBeVisible()
    const details = screen.getByRole("link", { name: "Welcome flow" })
    const nativeClick = vi.fn((event: Event) => event.defaultPrevented)
    document.addEventListener(
      "click",
      (event) => {
        nativeClick(event)
        event.preventDefault()
      },
      { once: true },
    )
    fireEvent.click(details, { ctrlKey: true })
    expect(nativeClick).toHaveReturnedWith(false)
    expect(router.state.location.pathname).toBe(`/repositories/${repositoryId}`)
    fireEvent.click(details)
    expect(
      await screen.findByText("Preview hosting is not available for this Build.", undefined, {
        timeout: 5_000,
      }),
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Expand sidebar", expanded: false })).toBeVisible()
    expect(router.state.location.pathname).toBe(
      `/repositories/${repositoryId}/prototypes/${prototypeId}`,
    )
    expect(screen.getByLabelText("By @mona").closest("a")).toHaveAttribute(
      "href",
      "https://github.com/mona",
    )

    expect(screen.getByRole("button", { name: "More actions" })).toBeVisible()
    expect(document.querySelector('form[action="/api/auth/session/sign-out"]')).not.toBeNull()
    expect(document.querySelector('form[action="/session"]')).toBeNull()

    const chooser = screen.getByRole("button", { name: /Build 1.*v1/i })
    function buildOption(name: RegExp) {
      if (chooser.getAttribute("aria-expanded") !== "true") fireEvent.click(chooser)
      return within(screen.getByRole("menu", { name: /Build 1/i })).getByRole("menuitem", { name })
    }
    const successful = buildOption(/v3.*Successful/i)
    const failed = buildOption(/v2.*Failed/i)
    const running = buildOption(/v4.*Running/i)
    const successfulLink = within(successful).getByRole("link")
    expect(successfulLink).toHaveAttribute(
      "href",
      `/repositories/${repositoryId}/prototypes/${prototypeId}?build=3`,
    )
    expect(failed).toHaveAttribute("aria-disabled", "true")
    expect(running).toHaveAttribute("aria-disabled", "true")
    expect(within(failed).queryByRole("link")).not.toBeInTheDocument()
    expect(within(running).queryByRole("link")).not.toBeInTheDocument()
    failed.focus()
    fireEvent.keyDown(failed, { key: "Enter" })
    fireEvent.click(buildOption(/v2.*Failed/i))
    const currentRunning = buildOption(/v4.*Running/i)
    currentRunning.focus()
    fireEvent.keyDown(currentRunning, { key: " " })
    fireEvent.click(buildOption(/v4.*Running/i))
    expect(chooser).toHaveAccessibleName(/Build 1.*v1/i)
    expect(router.state.location.pathname).toBe(
      `/repositories/${repositoryId}/prototypes/${prototypeId}`,
    )
    expect(router.state.location.search).toBe("")

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }))
    fireEvent.click(within(buildOption(/v3.*Successful/i)).getByRole("link"))
    await waitFor(() => expect(router.state.location.search).toBe("?build=3"))
    expect(await screen.findByText("Build 3 has no preview")).toBeVisible()
    expect(screen.getByRole("button", { name: "Collapse sidebar", expanded: true })).toBeVisible()
    await act(async () =>
      router.navigate(
        `/repositories/${repositoryId}/prototypes/${entraPrototypeId}?view=minimized`,
      ),
    )
    expect((await screen.findByLabelText("By Mona")).closest("a")).toBeNull()
    expect(document.querySelector(".review-workspace-layer")).toHaveAttribute(
      "data-minimized",
      "false",
    )
    await act(async () =>
      router.navigate(`/repositories/${repositoryId}/prototypes/${fallbackPrototypeId}`),
    )
    expect((await screen.findByLabelText("By sam@example.test")).closest("a")).toBeNull()
    await act(async () =>
      router.navigate(`/repositories/${repositoryId}/prototypes/${unknownProviderPrototypeId}`),
    )
    expect((await screen.findByLabelText("By legacy-author")).closest("a")).toBeNull()
    await act(async () =>
      router.navigate(`/repositories/${repositoryId}/prototypes/${unknownPrototypeId}`),
    )
    expect((await screen.findByLabelText("Unknown author")).closest("a")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))
    await act(() => router.navigate(`/repositories/${repositoryId}`))
    expect(await screen.findByRole("region", { name: "Prototypes" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Expand sidebar", expanded: false })).toBeVisible()
  }, 15_000)

  it("uses Hub theme for gallery and responsive saved Build screenshots", async () => {
    const data = previewRecords({ canBranch: false })
    const { galleryPath, path, repository, prototype, historical, latest } = data
    function screenshotUrl(number: number, variant: string) {
      return `${window.location.origin}/api${path}/builds/${number}/screenshots/${variant}`
    }
    function savedBuild(build: typeof historical) {
      return {
        ...build,
        previewUrl: null,
        privatePreviewUrl: undefined,
        desktopScreenshotUrl: screenshotUrl(build.number, "desktop"),
        narrowScreenshotUrl: screenshotUrl(build.number, "narrow"),
      }
    }
    const current = {
      ...savedBuild(latest),
      desktopDarkScreenshotUrl: screenshotUrl(latest.number, "desktop-dark"),
      narrowDarkScreenshotUrl: screenshotUrl(latest.number, "narrow-dark"),
    }
    const partial = {
      ...savedBuild({ ...historical, number: 2 }),
      desktopDarkScreenshotUrl: screenshotUrl(2, "desktop-dark"),
    }
    const older = savedBuild(historical)
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository]),
      ...previewHandlers({
        ...data,
        prototype: { ...prototype, builds: [current, partial, older] },
        selectedBuild: current,
        showPrototypeInfo: false,
      }),
      http.get(`/api${galleryPath}`, () =>
        Response.json({
          repository,
          prototypes: [
            {
              ...prototype,
              builds: [],
              reviewBuild: {
                number: current.number,
                desktopScreenshotUrl: current.desktopScreenshotUrl,
                desktopDarkScreenshotUrl: current.desktopDarkScreenshotUrl,
              },
            },
          ],
          authors: [],
          pagination: { page: 1, pageSize: 24, pageCount: 1, totalCount: 1 },
        }),
      ),
    )
    const narrowQuery = "(max-width: 40rem)"
    const matchMedia = window.matchMedia.bind(window)
    const mediaEvents = new EventTarget()
    const narrowViewport = {
      ...matchMedia(narrowQuery),
      matches: false,
      addEventListener: mediaEvents.addEventListener.bind(mediaEvents),
      removeEventListener: mediaEvents.removeEventListener.bind(mediaEvents),
    }
    vi.spyOn(window, "matchMedia").mockImplementation((query) =>
      query === narrowQuery ? narrowViewport : matchMedia(query),
    )

    const router = await renderHubFlow(api, galleryPath)
    const gallery = screen.getByRole("region", { name: "Prototypes" })
    function galleryImage() {
      return within(gallery).getByRole("img", {
        name: `${prototype.name}, Build ${current.number}`,
      })
    }
    expect(galleryImage()).toHaveAttribute("src", current.desktopScreenshotUrl)
    fireEvent.click(screen.getByRole("button", { name: "Account menu for @octocat" }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Dark" }))
    expect.soft(galleryImage()).toHaveAttribute("src", current.desktopDarkScreenshotUrl)

    await router.settle(() =>
      fireEvent.click(within(gallery).getByRole("link", { name: prototype.name })),
    )
    function expectSavedScreenshot(url: string) {
      const image = screen.getByRole("img", { name: "Saved Build screenshot" })
      // jsdom does not select picture sources; check the first matching source or the image.
      const source = [...(image.closest("picture")?.querySelectorAll("source") ?? [])].find(
        ({ media }) => !media || window.matchMedia(media).matches,
      )
      const link = screen.getByRole("link", { name: "Open saved screenshot" })
      expect
        .soft({
          image: source?.srcset ?? image.getAttribute("src"),
          link: link.getAttribute("href"),
        })
        .toEqual({ image: url, link: url })
    }

    expectSavedScreenshot(current.desktopDarkScreenshotUrl)
    act(() => {
      narrowViewport.matches = true
      mediaEvents.dispatchEvent(
        Object.assign(new Event("change"), { matches: true, media: narrowQuery }),
      )
    })
    expectSavedScreenshot(current.narrowDarkScreenshotUrl)
    fireEvent.click(screen.getByRole("button", { name: "Use light theme" }))
    expectSavedScreenshot(current.narrowScreenshotUrl)
    fireEvent.click(screen.getByRole("button", { name: "Use dark theme" }))

    await router.settle(() => router.navigate(`${path}?build=${partial.number}`))
    expectSavedScreenshot(partial.narrowScreenshotUrl)
    await router.settle(() => router.navigate(`${path}?build=${older.number}`))
    expectSavedScreenshot(older.narrowScreenshotUrl)
  })

  it("sends a member's draft edit in real mode and shows its registration without extra permissions", async () => {
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const prototypeId = "22222222-2222-4222-8222-222222222222"
    const userId = "44444444-4444-4444-8444-444444444444"
    const repository = { id: repositoryId, nameWithOwner: "team/design", defaultBranch: "main" }
    const path = `/repositories/${repositoryId}/prototypes/${prototypeId}`
    const details = {
      name: "🧪".repeat(255),
      description: "🌱".repeat(500),
      startPage: `/${"é".repeat(1020)}?q=1#hi`,
    }
    let submission: unknown
    let prototype = {
      id: prototypeId,
      repositoryId,
      name: "prototype/draft",
      branchName: "prototype/draft",
      description: null as string | null,
      startPage: "/",
      authorLogin: null as string | null,
      authorName: null as string | null,
      authorProvider: null as string | null,
      canEdit: true,
      latestBuild: null,
      builds: [],
    }
    const patch = vi.fn(async ({ request }: { request: Request }) => {
      const input = (await request.json()) as typeof details
      submission = input
      prototype = {
        ...prototype,
        ...input,
        authorLogin: "member@example.test",
        authorName: "Member",
        authorProvider: "entra",
      }
      return Response.json({ repository, prototype, selectedBuild: null })
    })
    const api = stubHubFetch(
      http.get(`${window.location.origin}/api/auth/session`, () =>
        Response.json({
          authenticated: true,
          membershipId: "55555555-5555-4555-8555-555555555555",
          userId,
          provider: "entra",
          login: "member@example.test",
          name: "Member",
          role: "MEMBER",
        }),
      ),
      http.get(`${window.location.origin}/api/workspace`, () =>
        Response.json({
          viewer: {
            id: userId,
            provider: "entra",
            login: "member@example.test",
            name: "Member",
            avatarUrl: null,
          },
          repositories: [repository],
          capabilities: {
            createPrototypes: false,
            reviewPrototypes: false,
            manageSharing: false,
            administerHub: false,
          },
        }),
      ),
      http.get(`${window.location.origin}/api${path}`, () =>
        Response.json({ repository, prototype, selectedBuild: null }),
      ),
      http.get(
        `${window.location.origin}/api${path}/review-comments`,
        () => new Response(null, { status: 404 }),
      ),
      http.patch(`${window.location.origin}/api${path}`, patch),
    )
    const router = await renderHubFlow(api, path)

    expect(screen.queryByRole("link", { name: "Create" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Branch from here" })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: "Edit prototype listings" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "More actions" })).toBeVisible()
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }))
    const editor = screen.getByRole("dialog", { name: "Edit prototype details" })
    fireEvent.change(within(editor).getByRole("textbox", { name: "Name" }), {
      target: { value: ` ${details.name} ` },
    })
    fireEvent.change(within(editor).getByRole("textbox", { name: "Description" }), {
      target: { value: ` ${details.description} ` },
    })
    fireEvent.change(within(editor).getByRole("textbox", { name: "Start page (optional)" }), {
      target: { value: details.startPage },
    })

    fireEvent.click(within(editor).getByRole("button", { name: "Save details" }))

    await waitFor(() => expect(editor).not.toBeInTheDocument())
    expect(patch).toHaveBeenCalledOnce()
    expect(submission).toEqual(details)
    expect(router.state.location.pathname).toBe(path)
    expect(screen.getByLabelText("By Member")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }))
    const reopened = screen.getByRole("dialog", { name: "Edit prototype details" })
    expect(within(reopened).getByRole("textbox", { name: "Name" })).toHaveValue(details.name)
    expect(within(reopened).getByRole("textbox", { name: "Description" })).toHaveValue(
      details.description,
    )
    expect(within(reopened).getByRole("textbox", { name: "Start page (optional)" })).toHaveValue(
      details.startPage,
    )
  }, 15_000)

  it("retains a rejected real start page and retries with a cleared description and default route", async () => {
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const prototypeId = "22222222-2222-4222-8222-222222222222"
    const userId = "44444444-4444-4444-8444-444444444444"
    const repository = { id: repositoryId, nameWithOwner: "team/design", defaultBranch: "main" }
    const path = `/repositories/${repositoryId}/prototypes/${prototypeId}`
    let prototype = {
      id: prototypeId,
      repositoryId,
      name: "Welcome",
      branchName: "prototype/welcome",
      description: "An existing description." as string | null,
      startPage: "/welcome",
      authorLogin: "another-author",
      canEdit: true,
      latestBuild: null,
      builds: [],
    }
    const submissions: unknown[] = []
    const patch = vi.fn(async ({ request }: { request: Request }) => {
      const input = (await request.json()) as {
        name: string
        description: string | null
        startPage: string
      }
      submissions.push(input)
      if (submissions.length === 1) {
        return Response.json(
          { error: "The API could not save the start page. Try again." },
          { status: 503 },
        )
      }
      prototype = { ...prototype, ...input }
      return Response.json({ repository, prototype, selectedBuild: null })
    })
    const api = stubHubFetch(
      http.get(`${window.location.origin}/api/auth/session`, () =>
        Response.json({
          authenticated: true,
          membershipId: "55555555-5555-4555-8555-555555555555",
          userId,
          provider: "github",
          login: "member",
          name: "Member",
          role: "MEMBER",
        }),
      ),
      http.get(`${window.location.origin}/api/workspace`, () =>
        Response.json({
          viewer: {
            id: userId,
            provider: "github",
            login: "member",
            name: "Member",
            avatarUrl: null,
          },
          repositories: [repository],
          capabilities: {
            createPrototypes: false,
            reviewPrototypes: false,
            manageSharing: false,
            administerHub: false,
          },
        }),
      ),
      http.get(`${window.location.origin}/api${path}`, () =>
        Response.json({ repository, prototype, selectedBuild: null }),
      ),
      http.get(
        `${window.location.origin}/api${path}/review-comments`,
        () => new Response(null, { status: 404 }),
      ),
      http.patch(`${window.location.origin}/api${path}`, patch),
    )
    await renderHubFlow(api, path)
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }))
    const editor = screen.getByRole("dialog", { name: "Edit prototype details" })
    const name = within(editor).getByRole("textbox", { name: "Name" })
    const description = within(editor).getByRole("textbox", { name: "Description" })
    const startPage = within(editor).getByRole("textbox", { name: "Start page (optional)" })
    fireEvent.change(name, { target: { value: "Revised welcome" } })
    fireEvent.change(description, { target: { value: "Keep my unsaved description." } })
    fireEvent.change(startPage, { target: { value: "/welcome?step=2#intro" } })

    fireEvent.click(within(editor).getByRole("button", { name: "Save details" }))

    expect(await within(editor).findByRole("alert")).toHaveTextContent(
      "The API could not save the start page. Try again.",
    )
    expect(name).toHaveValue("Revised welcome")
    expect(description).toHaveValue("Keep my unsaved description.")
    expect(startPage).toHaveValue("/welcome?step=2#intro")
    expect(prototype.name).toBe("Welcome")
    expect(within(editor).getByRole("button", { name: "Save details" })).toBeEnabled()
    fireEvent.change(description, { target: { value: "   " } })
    fireEvent.change(startPage, { target: { value: "   " } })
    fireEvent.click(within(editor).getByRole("button", { name: "Save details" }))

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(editor).not.toBeInTheDocument())
    expect(submissions).toEqual([
      {
        name: "Revised welcome",
        description: "Keep my unsaved description.",
        startPage: "/welcome?step=2#intro",
      },
      { name: "Revised welcome", description: null, startPage: "/" },
    ])
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }))
    const reopened = screen.getByRole("dialog", { name: "Edit prototype details" })
    expect(within(reopened).getByRole("textbox", { name: "Description" })).toHaveValue("")
    expect(within(reopened).getByRole("textbox", { name: "Start page (optional)" })).toHaveValue(
      "/",
    )
  }, 15_000)

  it("returns not-found for a standalone Build detail URL", async () => {
    const buildPath = "/repositories/2001/prototypes/1/builds/3"
    const buildRead = vi.fn(() => Response.json({ error: "Build not found." }, { status: 404 }))
    const api = stubHubFetch(
      http.get(`${window.location.origin}/api/workspace`, () =>
        Response.json({
          viewer: {
            id: "22222222-2222-4222-8222-222222222222",
            provider: "github",
            login: "octocat",
            name: "Octocat",
            avatarUrl: null,
          },
          repositories: [],
        }),
      ),
      http.get(`${window.location.origin}/api${buildPath}`, buildRead),
    )

    await renderHubFlow(api, buildPath)

    expect(await screen.findByRole("heading", { name: "Page or record not found" })).toBeVisible()
    expect(screen.getByText("404")).toBeVisible()
    expect(buildRead).not.toHaveBeenCalled()
  })

  it("shows a repository failure instead of an empty index", async () => {
    vi.stubEnv("MODE", "mock")
    vi.stubEnv("DEV", true)
    const repositoryId = "11111111-1111-4111-8111-111111111111"
    const userId = "22222222-2222-4222-8222-222222222222"
    const api = stubHubFetch(
      http.get(`${window.location.origin}/api/auth/session`, () =>
        Response.json({
          authenticated: true,
          membershipId: "33333333-3333-4333-8333-333333333333",
          userId,
          provider: "github",
          login: "octocat",
          name: "Octocat",
          role: "MEMBER",
        }),
      ),
      http.get(`${window.location.origin}/api/workspace`, () =>
        Response.json({
          viewer: { id: userId, login: "octocat", name: "Octocat", avatarUrl: null },
          repositories: [{ id: repositoryId, nameWithOwner: "team/design", defaultBranch: "main" }],
          capabilities: {
            createPrototypes: false,
            reviewPrototypes: false,
            manageSharing: false,
            administerHub: false,
          },
        }),
      ),
      http.get(`${window.location.origin}/api/repositories/${repositoryId}`, () =>
        Response.json({ error: "Repository index unavailable." }, { status: 500 }),
      ),
    )

    await renderHubFlow(api, `/repositories/${repositoryId}`)

    expect(await screen.findByText("Repository index unavailable.")).toBeVisible()
    expect(screen.queryByRole("heading", { name: "No prototypes yet" })).not.toBeInTheDocument()
  }, 15_000)
})
