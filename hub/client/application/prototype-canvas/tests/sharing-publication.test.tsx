import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import type { ShareLink, SharePage } from "@hooks/use-canvas-share-links/types"
import { controlsEnvelope, type ControlsEnvelope } from "@utils/prototype-controls-protocol"
import {
  importedPrototype,
  publicationHub,
  publicationState,
} from "@utils/resolve-prototype-publication/fixtures"

import { sharingFixture } from "./sharing-fixture"
import { isHubStatusRequest } from "./is-hub-status-request"
import { App } from ".."

describe("App()", () => {
  it("opens internal review for a repository reader without requesting public links or publishing", async () => {
    const { fetch } = sharingFixture(publicationState, {
      ...publicationHub,
      state: "connected",
      prototype: {
        ...importedPrototype,
        build: { ...importedPrototype.build!, url: `${importedPrototype.build!.url}?build=1` },
        canEdit: false,
        canManageShareLinks: false,
      },
    })
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Published" })
    fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
    const page = await screen.findByRole("main", { name: "Share prototype" })
    expect(await within(page).findByRole("textbox", { name: "Internal link" })).toHaveValue(
      `${importedPrototype.build!.url}?view=minimized`,
    )
    expect(
      within(page).queryByRole("button", { name: "Create share link" }),
    ).not.toBeInTheDocument()
    expect(
      fetch.mock.calls.some(
        ([path]) => path === "/api/publish" || path === "/api/hub/share-links/list",
      ),
    ).toBe(false)
    view.unmount()
  })

  it("stores and shares ordinary edits without app-owned values from active or unvisited pages", async () => {
    const sharedSettings = { "rc.navigation.tab": '"Summary"', "rc.unvisited.tab": '"Review"' }
    const editedSettings = { ...sharedSettings, "rc.navigation.tab": '"Activity"' }
    const savedQuery = new URLSearchParams({
      ...sharedSettings,
      "rc.unvisited.page": '"/legacy"',
    })
    const { fetch } = sharingFixture(publicationState, {
      ...publicationHub,
      state: "connected",
      prototype: { ...importedPrototype, canManageShareLinks: true },
    })
    const shareId = "12345678-1234-4234-8234-000000000001"
    const link = {
      id: shareId,
      label: "Review",
      buildNumber: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: { login: "octocat", name: null },
      url: `https://hub.example.com/shared/${shareId}`,
      status: "active",
      viewerCanRevoke: true,
      hasPassword: false,
    } satisfies ShareLink
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/hub/share-links/list")
        return Response.json({
          shareLinks: [link],
          hasMore: false,
          nextCursor: null,
        })
      if (path === "/api/hub/share-links/open") return Response.json({ opened: true })
      const response = await respond(path, options)
      return path === "/api/hub/share-links/context"
        ? Response.json({ ...(await response.json()), controlSettingsIncluded: true })
        : response
    })
    const origin = "http://localhost:4321"
    const view = render(
      <App
        config={{ name: "Demo", prototypeUrl: `${origin}/linked?${savedQuery}`, token: "local" }}
      />,
    )
    const frame = view.container.querySelector("iframe")!.contentWindow!
    const declaration = {
      version: 1,
      scope: "navigation",
      controls: [
        {
          id: "page",
          label: "Page",
          type: "text",
          default: "/fallback",
          binding: {
            type: "api",
            object: "navigation",
            read: "readPage",
            write: "writePage",
            pollMs: 250,
            initial: "app",
          },
        },
        {
          id: "tab",
          label: "Tab",
          type: "text",
          default: "Details",
          binding: { type: "query", key: "tab", mode: "in-place" },
        },
      ],
    } as const
    const values = { page: "/linked", tab: "Details" }
    const inactiveDeclaration = { ...declaration, scope: "unvisited", container: "#unvisited" }
    let sequence = 0
    const post = vi.spyOn(frame, "postMessage").mockImplementation((data: unknown) => {
      if (!controlsEnvelope(data) || !["hello", "command"].includes(data.type)) return
      if (data.command?.operation === "restore" && typeof data.command.values?.tab === "string")
        values.tab = data.command.values.tab
      if (data.command?.operation === "update" && typeof data.command.value === "string") {
        if (data.command.id === "page") values.page = data.command.value
        if (data.command.id === "tab") values.tab = data.command.value
      }
      const { protocol, version, epoch, requestId } = data
      const reply: ControlsEnvelope = {
        protocol,
        version,
        epoch,
        requestId,
        type: "reply",
        sequence: ++sequence,
        state: {
          status: "ready",
          runtimeAvailable: true,
          inactiveDeclarations: [inactiveDeclaration],
          scopes: [
            {
              declaration,
              fingerprint: JSON.stringify(declaration),
              snapshot: {
                revision: sequence,
                values: { ...values },
                visible: { page: true, tab: true },
                groups: {},
                actions: {},
              },
            },
          ],
        },
      }
      queueMicrotask(() =>
        window.dispatchEvent(new MessageEvent("message", { origin, source: frame, data: reply })),
      )
    })

    await screen.findByRole("button", { name: "Published" })
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    const tab = await screen.findByRole("textbox", { name: "Tab" })
    await waitFor(() => expect(tab).toHaveValue("Summary"))
    const page = screen.getByRole("textbox", { name: "Page" })
    expect(page).toHaveValue("/linked")

    fireEvent.change(page, { target: { value: "/edited" } })
    await waitFor(() => expect(values.page).toBe("/edited"))
    fireEvent.change(tab, { target: { value: "Activity" } })
    await waitFor(() => {
      const queries = post.mock.calls.flatMap(([data]) =>
        controlsEnvelope(data) && data.command?.operation === "url" ? [data.command.query] : [],
      )
      expect(Object.fromEntries(new URLSearchParams(queries.at(-1)))).toEqual(editedSettings)
    })

    fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
    fireEvent.click(await screen.findByRole("button", { name: "Open Review, Build #1" }))
    const payload = await waitFor(() => {
      const request = fetch.mock.calls.find(([path]) => path === "/api/hub/share-links/open")
      const body = request?.[1]?.body
      if (typeof body !== "string") throw new Error("Expected a published share link request.")
      return JSON.parse(body) as { controlsQuery?: string }
    })
    expect(Object.fromEntries(new URLSearchParams(payload.controlsQuery))).toEqual(editedSettings)
    view.unmount()
  })

  it("submits passwords separately and follows list policy changes without changing the Build", async () => {
    const readerOrigin = "https://reader.example"
    const prototype = {
      ...importedPrototype,
      canManageShareLinks: true,
      publicShareOrigin: readerOrigin,
      shareLinkPasswordRequirement: "required" as const,
    }
    const { fixture, fetch } = sharingFixture(publicationState, {
      ...publicationHub,
      state: "connected",
      prototype,
    })
    const existingId = "12345678-1234-4234-8234-000000000001"
    const existing = {
      id: existingId,
      url: `${readerOrigin}/s/${existingId}`,
      label: "Existing review",
      buildNumber: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: { login: "fixture-author", name: null },
      status: "active",
      viewerCanRevoke: true,
      hasPassword: false,
    } satisfies ShareLink
    const protectedId = "12345678-1234-4234-8234-000000000002"
    const protectedLink = {
      ...existing,
      id: protectedId,
      url: `${readerOrigin}/s/${protectedId}`,
      label: "Protected review",
      hasPassword: true,
    }
    const legacyId = "12345678-1234-4234-8234-000000000003"
    const legacy = {
      ...existing,
      id: legacyId,
      url: `${publicationHub.hubOrigin}/shared/${legacyId}`,
      label: "Legacy review",
    }
    let requirement: SharePage["shareLinkPasswordRequirement"] = "required"
    let links: ShareLink[] = [existing]
    const create = vi
      .fn<(input: unknown) => Response>()
      .mockImplementationOnce(() => {
        links = [existing, protectedLink]
        return Response.json(protectedLink)
      })
      .mockImplementationOnce(() => {
        requirement = null
        links = []
        return Response.json(
          { code: "share_reader_origin_changed", error: "The public share reader changed." },
          { status: 409 },
        )
      })
      .mockImplementationOnce(() => {
        links = [legacy]
        return Response.json(legacy)
      })
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation(async (path, options) => {
      if (path === "/api/hub/share-links/list")
        return Response.json({
          shareLinks: links,
          hasMore: false,
          nextCursor: null,
          shareLinkPasswordRequirement: requirement,
        })
      if (path === "/api/hub/share-links/create") {
        if (typeof options?.body !== "string") throw new Error("Expected a JSON body.")
        const input: unknown = JSON.parse(options.body)
        return create(input)
      }
      return respond(path, options)
    })

    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Published" })
    fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
    const page = within(await screen.findByRole("main", { name: "Share prototype" }))
    function submit(label: string) {
      fireEvent.change(page.getByRole("textbox", { name: "Label" }), { target: { value: label } })
      fireEvent.click(page.getByRole("button", { name: "Create share link" }))
    }

    const requiredPassword = await page.findByLabelText<HTMLInputElement>(/^Password/)
    const generated = requiredPassword.value
    expect(requiredPassword).toBeRequired()
    expect(generated).not.toBe("")
    const existingCopy = { name: "Copy Existing review, Build #1" }
    expect(
      await page.findByRole("button", { name: "Delete Existing review, Build #1" }),
    ).toBeEnabled()
    expect(page.getByRole("button", { name: "Open Existing review, Build #1" })).toBeDisabled()
    expect(page.queryByRole("button", existingCopy)).not.toBeInTheDocument()
    expect(page.queryByDisplayValue(existing.url)).not.toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()

    submit(protectedLink.label)
    expect(
      await page.findByRole("textbox", { name: "Protected review, Build #1 URL" }),
    ).toHaveValue(protectedLink.url)
    await waitFor(() =>
      expect(page.getByRole("button", { name: "Create share link" })).toBeEnabled(),
    )

    fixture.hub.prototype = { ...prototype, build: { ...importedPrototype.build!, number: 2 } }
    requirement = "optional"
    fireEvent.focus(window)
    expect(await page.findByRole("button", existingCopy)).toBeEnabled()
    const optionalPassword = page.getByLabelText<HTMLInputElement>(/^Password/)
    expect(optionalPassword).not.toBeRequired()
    expect(optionalPassword.value).not.toBe("")
    fireEvent.change(optionalPassword, { target: { value: "" } })
    submit("Without a password")

    await waitFor(() => {
      expect(page.queryByLabelText(/^Password/)).not.toBeInTheDocument()
      expect(page.getByRole("button", { name: "Create share link" })).toBeEnabled()
    })
    expect(create).toHaveBeenCalledTimes(2)
    submit(legacy.label)
    expect(await page.findByRole("textbox", { name: "Legacy review, Build #1 URL" })).toHaveValue(
      legacy.url,
    )
    const pinned = { target: "fixture", buildNumber: 1, expiration: "seven_days" }
    expect(create.mock.calls.map(([input]) => input)).toEqual([
      { ...pinned, label: protectedLink.label, password: generated },
      { ...pinned, label: "Without a password" },
      { ...pinned, label: legacy.label },
    ])
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/hub/share-links/context"),
    ).toHaveLength(1)
    view.unmount()
  })

  it("removes old reader Copy actions even if restarting the list fails", async () => {
    const readerOrigin = "https://reader.example"
    const { fetch } = sharingFixture(publicationState, {
      ...publicationHub,
      state: "connected",
      prototype: {
        ...importedPrototype,
        canManageShareLinks: true,
        publicShareOrigin: readerOrigin,
      },
    })
    const id = "12345678-1234-4234-8234-000000000001"
    const listed = {
      id,
      url: `${readerOrigin}/s/${id}`,
      label: "Review",
      buildNumber: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      createdAt: new Date().toISOString(),
      createdBy: { login: "fixture-author", name: null },
      status: "active",
      viewerCanRevoke: true,
      hasPassword: false,
    } satisfies ShareLink
    const recoveryId = "12345678-1234-4234-8234-000000000002"
    const recovery = {
      ...listed,
      id: recoveryId,
      url: `${readerOrigin}/s/${recoveryId}`,
      label: "New review",
    }
    const moved = { ...listed, url: `https://new-reader.example/s/${id}` }
    const cursor = "old-reader-page"
    function completePage(row: ShareLink) {
      return Response.json({ shareLinks: [row], hasMore: false, nextCursor: null })
    }
    let finishRestart!: (response: Response) => void
    const restarting = new Promise<Response>((resolve) => {
      finishRestart = resolve
    })
    const list = vi
      .fn<(input: unknown) => Promise<Response>>()
      .mockResolvedValueOnce(completePage(listed))
      .mockResolvedValueOnce(Response.json({ error: "List unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({ shareLinks: [listed], hasMore: true, nextCursor: cursor }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { code: "share_reader_origin_changed", error: "The public share reader changed." },
          { status: 409 },
        ),
      )
      .mockReturnValueOnce(restarting)
      .mockResolvedValueOnce(completePage(moved))
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation((path, options) => {
      if (path === "/api/hub/share-links/create") return Promise.resolve(Response.json(recovery))
      if (path === "/api/hub/share-links/list") {
        if (typeof options?.body !== "string") throw new Error("Expected a JSON body.")
        const input: unknown = JSON.parse(options.body)
        return list(input)
      }
      return respond(path, options)
    })

    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Published" })
    fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
    const page = within(await screen.findByRole("main", { name: "Share prototype" }))
    const listedCopy = { name: "Copy Review, Build #1" }
    const recoveryCopy = { name: "Copy New review, Build #1" }
    expect(await page.findByRole("button", listedCopy)).toBeEnabled()
    fireEvent.change(page.getByRole("textbox", { name: "Label" }), {
      target: { value: recovery.label },
    })
    fireEvent.click(page.getByRole("button", { name: "Create share link" }))
    expect(await page.findByRole("button", recoveryCopy)).toBeEnabled()
    expect(page.getByRole("button", listedCopy)).toBeEnabled()

    const refresh = page.getByRole("button", { name: "Refresh links" })
    await waitFor(() => expect(refresh).toBeEnabled())
    fireEvent.click(refresh)
    function expectOldCopyAbsent() {
      expect(page.queryByRole("button", listedCopy)).not.toBeInTheDocument()
      expect(page.queryByRole("button", recoveryCopy)).not.toBeInTheDocument()
      expect(page.queryByDisplayValue(listed.url)).not.toBeInTheDocument()
      expect(page.queryByDisplayValue(recovery.url)).not.toBeInTheDocument()
    }
    await waitFor(() => {
      expect(list).toHaveBeenCalledTimes(5)
      expectOldCopyAbsent()
    })

    await act(async () => {
      finishRestart(Response.json({ error: "List still unavailable" }, { status: 503 }))
      await restarting
    })
    await waitFor(() => expect(refresh).toBeEnabled())
    expectOldCopyAbsent()
    expect(list).toHaveBeenCalledTimes(5)

    fireEvent.click(refresh)
    expect(await page.findByRole("button", listedCopy)).toBeEnabled()
    expect(page.getByRole("textbox", { name: "Review, Build #1 URL" })).toHaveValue(moved.url)
    expect(page.queryByRole("button", recoveryCopy)).not.toBeInTheDocument()
    const firstPage = { target: "fixture" }
    expect(list.mock.calls.slice(2).map(([input]) => input)).toEqual([
      firstPage,
      { ...firstPage, cursor },
      firstPage,
      firstPage,
    ])
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/hub/share-links/context"),
    ).toHaveLength(1)
    expect(
      fetch.mock.calls.filter(([path]) => path === "/api/hub/share-links/create"),
    ).toHaveLength(1)
    view.unmount()
  })

  it.each([false, true])(
    "dispatches only explicit Publish, blocks duplicates and waits for Manage share links without navigating (older Hub: %s)",
    async (olderHub) => {
      const { fixture, fetch } = sharingFixture(
        undefined,
        olderHub
          ? {
              ...publicationHub,
              canPublish: undefined,
              repositoryAuthorized: true,
              registrationReason: "remote_branch_missing",
            }
          : publicationHub,
      )
      const view = render(
        <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
      )
      await screen.findByRole("button", { name: "Publish" })
      fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
      if (olderHub)
        expect(
          within(screen.getByRole("alertdialog")).getByText(
            /has not confirmed publishing permission/,
          ),
        ).toBeInTheDocument()
      expect(fetch.mock.calls.some(([path]) => path === "/api/publish")).toBe(false)
      const publish = within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Publish",
      })
      fireEvent.click(publish)
      fireEvent.click(publish)
      await waitFor(() =>
        expect(fetch.mock.calls.filter(([path]) => path === "/api/publish")).toHaveLength(1),
      )
      await screen.findByRole("dialog", { name: "Preparing your prototype" })
      expect(
        within(screen.getByRole("dialog")).queryByRole("button", {
          name: "Waiting for Copilot",
        }),
      ).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Close sharing readiness" }))
      fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
      expect(screen.getByRole("dialog", { name: "Preparing your prototype" })).toBeInTheDocument()
      fixture.hub = {
        ...publicationHub,
        state: "connected",
        prototype: { ...importedPrototype, canManageShareLinks: true },
      }
      fireEvent.focus(window)
      const manageDialog = await screen.findByRole("alertdialog", { name: "Ready to share" })
      const manage = await waitFor(() => {
        const button = screen
          .getAllByRole("button", { name: "Share prototype" })
          .find((candidate) => manageDialog.contains(candidate))
        expect(button).toBeDefined()
        return button
      })
      if (!manage) throw new Error("Expected a Share prototype action.")
      expect(screen.queryByRole("main", { name: "Share prototype" })).not.toBeInTheDocument()
      expect(fetch.mock.calls.some(([path]) => path.includes("/share-links/"))).toBe(false)
      fireEvent.click(manage)
      await screen.findByRole("main", { name: "Share prototype" })
      expect(fetch.mock.calls.filter(([path]) => path === "/api/publish")).toHaveLength(1)
      expect(fetch.mock.calls.some(([path]) => path === "/api/hub/share-links/create")).toBe(false)
      view.unmount()
    },
  )
  it("reports older-Hub publishing failures without claiming publication or sharing readiness", async () => {
    const { fetch } = sharingFixture(undefined, {
      ...publicationHub,
      canPublish: undefined,
      repositoryAuthorized: true,
    })
    const original = fetch.getMockImplementation()!
    fetch.mockImplementation((path) =>
      path === "/api/publish"
        ? Promise.resolve(
            new Response(JSON.stringify({ error: "Repository write access denied." }), {
              status: 403,
            }),
          )
        : original(path),
    )
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Publish" })
    fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Publish" }),
    )
    await waitFor(() =>
      expect(
        within(screen.getByRole("alertdialog")).getByText("Repository write access denied."),
      ).toBeInTheDocument(),
    )
    expect(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Retry publish" }),
    ).toBeEnabled()
    expect(
      within(screen.getByRole("alertdialog")).queryByRole("button", { name: "Share prototype" }),
    ).not.toBeInTheDocument()
    expect(fetch.mock.calls.filter(([path]) => path === "/api/publish")).toHaveLength(1)
    expect(fetch.mock.calls.some(([path]) => path.includes("/share-links/"))).toBe(false)
    view.unmount()
  })
  it.each(["requested", "failed"] as const)(
    "opens the older published Build directly for a read-only author while newer publication is %s",
    async (requestState) => {
      const { fetch } = sharingFixture(
        {
          ...publicationState,
          stats: { ...publicationState.stats, workingTree: "changed" },
          publishRequest: {
            state: requestState,
            requestedAt: new Date().toISOString(),
            commitSha: publicationState.stats.commitSha,
            error: requestState === "failed" ? "New publication failed" : null,
          },
        },
        {
          ...publicationHub,
          state: "connected",
          prototype: {
            ...importedPrototype,
            canEdit: false,
            canManageShareLinks: true,
            build: { ...importedPrototype.build!, commitSha: "b".repeat(40) },
            currentBuild: {
              commitSha: publicationState.stats.commitSha!,
              state: requestState === "failed" ? "failed" : "queued",
            },
          },
        },
      )
      const respond = fetch.getMockImplementation()!
      let resolveInitialHub!: (response: Response) => void
      const initialHub = new Promise<Response>((resolve) => {
        resolveInitialHub = resolve
      })
      let initialHubResponse: Promise<Response> | undefined
      fetch.mockImplementation((path, options) => {
        if (path === "/api/hub/open" && !initialHubResponse) {
          initialHubResponse = respond(path, options)
          return initialHub
        }
        return respond(path, options)
      })
      const view = render(
        <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
      )
      // Commit the initial Hub identity before opening a scope-bound share context.
      await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/hub/open", expect.anything()))
      await act(async () => {
        resolveInitialHub(await initialHubResponse!)
        await initialHub
      })
      await waitFor(() => expect(screen.getByRole("button", { name: "Welcome" })).toBeEnabled())
      fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
      const page = await screen.findByRole("main", { name: "Share prototype" })
      const version = await within(page).findByRole("combobox", { name: "Version" })
      expect(version).toHaveDisplayValue("Build 1 (latest)")
      expect(
        within(page).getByText(/Local and uncommitted changes are not included\./),
      ).toBeInTheDocument()
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(
        fetch.mock.calls.some(
          ([path]) => path === "/api/publish" || path === "/api/hub/share-links/create",
        ),
      ).toBe(false)
      view.unmount()
    },
  )
  it("opens sharing without publishing and restores focus while keeping a newer Build out of its target", async () => {
    let buildNumber = 1
    const calls: string[] = []
    const prototype = { ...importedPrototype, canManageShareLinks: true }
    vi.stubGlobal(
      "fetch",
      vi.fn((path: string) => {
        calls.push(path)
        if (path.startsWith("/api/hub/events?")) throw new Error("No live connection")
        const data = isHubStatusRequest(path)
          ? {
              ...publicationHub,
              state: "connected",
              prototype: { ...prototype, build: { ...prototype.build, number: buildNumber } },
            }
          : path === "/api/hub/share-links/context"
            ? {
                target: "fixture",
                repository: publicationHub.repository,
                branch: publicationHub.branch,
                hubOrigin: publicationHub.hubOrigin,
                prototype,
              }
            : path === "/api/hub/share-links/list"
              ? { shareLinks: [], hasMore: false, nextCursor: null }
              : path === "/api/hub/comments"
                ? { comments: [], hasMore: false, nextCursor: null }
                : publicationState
        return Promise.resolve(new Response(JSON.stringify(data)))
      }),
    )
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await waitFor(() => expect(calls).toContain("/api/hub/open"))
    await waitFor(() => expect(screen.getByRole("button", { name: "Welcome" })).toBeEnabled())
    const frame = view.container.querySelector("iframe")
    const previewShell = frame?.closest("main")
    const source = frame?.getAttribute("src")
    const share = screen.getByRole("button", { name: "Share prototype" })
    fireEvent.click(share)
    const page = await screen.findByRole("main", { name: "Share prototype" })
    expect(page.parentElement).toHaveClass("canvas-base")
    expect(screen.queryByRole("dialog", { name: "Share prototype" })).not.toBeInTheDocument()
    expect(previewShell).toHaveAttribute("inert")
    expect(previewShell).toHaveAttribute("aria-hidden", "true")
    expect(previewShell).toHaveClass("canvas-shell--inactive")
    expect(view.container.querySelector("iframe")).toBe(frame)
    const version = await within(page).findByRole("combobox", { name: "Version" })
    expect(version).toHaveDisplayValue("Build 1 (latest)")
    buildNumber = 2
    fireEvent.focus(window)
    await waitFor(() => expect(calls).toContain("/api/hub/activity"))
    expect(version).toHaveDisplayValue("Build 1 (latest)")
    expect(calls).not.toContain("/api/hub/share-links/create")
    expect(calls).not.toContain("/api/publish")
    fireEvent.click(within(page).getByRole("button", { name: "Back to preview" }))
    expect(screen.queryByRole("main", { name: "Share prototype" })).not.toBeInTheDocument()
    expect(previewShell).not.toHaveAttribute("inert")
    expect(previewShell).not.toHaveAttribute("aria-hidden")
    expect(previewShell).not.toHaveClass("canvas-shell--inactive")
    expect(view.container.querySelector("iframe")).toBe(frame)
    expect(frame).toHaveAttribute("src", source)
    expect(document.activeElement).toBe(share)
    view.unmount()
  })
})
