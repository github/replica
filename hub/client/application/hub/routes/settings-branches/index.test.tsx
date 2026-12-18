import { fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "../fixtures/authenticated-workspace"
import { renderHubFlow } from "../fixtures/render-hub-flow"

function response() {
  return {
    repository: {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
      capabilities: {
        reviewPrototypes: true,
        manageSharing: false,
        administerRepository: true,
      },
    },
    prefixes: ["fix/"],
    revision: "default-branch-revision",
    configText: JSON.stringify({ version: 1, hub: { excludedBranches: ["fix/"] } }),
    permissions: { state: "available", detail: "Write access is available." },
    workflow: { state: "unknown", detail: "Hub cannot verify that workflows read exclusions." },
  }
}

function editAndAdd(value: string) {
  fireEvent.click(screen.getByRole("button", { name: "Edit" }))
  const editor = screen.getByRole("dialog", { name: "Edit branch exclusions" })
  fireEvent.change(within(editor).getByRole("textbox", { name: "Add prefixes" }), {
    target: { value },
  })
  fireEvent.click(within(editor).getByRole("button", { name: "Add" }))
  return editor
}

describe("SettingsBranches()", () => {
  it.each([
    {
      state: "missing" as const,
      title: "GitHub permissions need attention",
    },
    {
      state: "unknown" as const,
      title: "Could not check GitHub permissions",
    },
  ])(
    "retains the $state permission state and offers setup or retry controls",
    async ({ state, title }) => {
      const data = response()
      data.permissions = {
        state,
        detail: "Check GitHub permissions.",
        ...(state === "missing"
          ? { settingsUrl: "https://github.com/settings/installations/123" }
          : {}),
      }
      const api = stubHubFetch(
        ...authenticatedWorkspace([data.repository]),
        http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      )
      await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
      const editor = editAndAdd("docs")

      expect(
        within(editor).getByText("Automatic pull request creation is unavailable"),
      ).toBeVisible()
      expect(within(editor).getByRole("button", { name: "Check again" })).toBeEnabled()
      expect(within(editor).getByText("Make this change manually")).toBeVisible()
      expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(screen.getByText(title)).toBeVisible()
      if (state === "missing")
        expect(within(editor).getByRole("link", { name: "Open GitHub settings" })).toHaveAttribute(
          "href",
          "https://github.com/settings/installations/123",
        )
    },
  )

  it("offers a manual copy with permission checks available and preserves unsafe JSON integers", async () => {
    const data = response()
    data.configText =
      '{"version":1,"retained":9007199254740993,"hub":{"excludedBranches":["fix/"]}}'
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
    )
    await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")

    fireEvent.click(within(editor).getByText("Make this change manually"))

    expect(
      within(editor).getByRole("button", { name: "Copy: Proposed .github/replica.json" }),
    ).toBeVisible()
    expect(within(editor).getByLabelText("Proposed .github/replica.json")).toHaveTextContent(
      '"retained":9007199254740993',
    )
  })

  it("uses the shared Settings layout and refreshes permission checks without discarding editor rows", async () => {
    const data = response()
    const path = `/api/repositories/${data.repository.id}/branch-exclusions`
    let available = false
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get(path, () =>
        Response.json({
          ...data,
          permissions: available
            ? data.permissions
            : { state: "unknown", detail: "GitHub is unavailable." },
        }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    expect(screen.getByRole("heading", { name: "Branch exclusions" })).toBeVisible()
    expect(screen.getByRole("link", { name: "All settings" })).toHaveAttribute(
      "href",
      `/settings?repositoryId=${data.repository.id}`,
    )
    expect(
      within(screen.getByLabelText("Settings sections"))
        .getByText("Branch exclusions")
        .closest("a"),
    ).toHaveAttribute("aria-current", "page")
    const editor = editAndAdd("docs")
    const add = within(editor).getByRole("textbox", { name: "Add prefixes" })
    fireEvent.change(add, { target: { value: "not-added-yet" } })
    fireEvent.click(within(editor).getByRole("button", { name: "Edit fix/" }))
    const activeEdit = within(editor).getByRole("textbox", { name: /^Branch prefix/ })
    fireEvent.change(activeEdit, { target: { value: "pending-edit" } })
    available = true
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )

    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByText("Added", { exact: true })).toBeVisible()
    expect(activeEdit).toHaveValue("pending-edit")
    expect(add).toHaveValue("not-added-yet")
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
    fireEvent.change(add, { target: { value: "" } })
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeEnabled()
    expect(api.requests.filter(({ url }) => new URL(url).pathname === path)).toHaveLength(2)
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it("submits the draft and revision once, opens the confirmed PR, and never shows the draft as saved", async () => {
    const data = response()
    let respond!: (response: Response) => void
    const result = new Promise<Response>((resolve) => {
      respond = resolve
    })
    const replace = vi.fn()
    const close = vi.fn()
    const popup = { closed: false, location: { replace }, close, opener: window }
    const open = vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      http.post("/api/repositories/:id/branch-exclusions", () => result),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs, chore")
    expect(open).not.toHaveBeenCalled()
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    fireEvent.click(within(editor).getByRole("button", { name: "Remove fix/" }))
    fireEvent.click(submit)
    fireEvent.click(submit)
    expect(within(editor).getByRole("button", { name: "Edit docs/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Remove docs/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: /^(Restore|Undo).*fix/ })).toBeDisabled()
    expect(open).toHaveBeenCalledOnce()
    expect(popup.opener).toBeNull()
    expect(replace).not.toHaveBeenCalled()
    const pullRequestUrl = "https://github.com/team/alpha/pull/12"
    await router.settle(() =>
      respond(
        Response.json({ state: "created", message: "Review and merge on GitHub.", pullRequestUrl }),
      ),
    )

    const writes = api.requests.filter(({ method }) => method === "POST")
    expect(writes).toHaveLength(1)
    expect(new URL(writes[0]!.url).pathname).toBe(
      `/api/repositories/${data.repository.id}/branch-exclusions`,
    )
    expect(await writes[0]!.json()).toEqual({
      prefixes: ["docs/", "chore/"],
      revision: data.revision,
    })
    expect(
      within(editor).getByRole("link", { name: "Open pull request on GitHub" }),
    ).toHaveAttribute("href", pullRequestUrl)
    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Edit docs/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Remove docs/" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: /^(Restore|Undo).*fix/ })).toBeDisabled()
    expect(submit).toBeDisabled()
    expect(replace).toHaveBeenCalledExactlyOnceWith(pullRequestUrl)
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(within(editor).getByRole("button", { name: "Close" }))

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open pull request on GitHub" })).toHaveAttribute(
      "href",
      pullRequestUrl,
    )
    expect(screen.getByText("fix/")).toBeVisible()
    expect(screen.queryByText("docs/")).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled()
  })

  it("keeps added rows and pending input after a failed permission check and allows recovery without a write", async () => {
    const data = response()
    let check: "initial" | "failed" | "recovered" = "initial"
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        check === "failed"
          ? Response.json({ error: "GitHub is temporarily unavailable." }, { status: 503 })
          : Response.json({
              ...data,
              permissions:
                check === "recovered"
                  ? data.permissions
                  : { state: "unknown", detail: "Check GitHub permissions." },
            }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    fireEvent.click(within(editor).getByRole("button", { name: "Edit fix/" }))
    const activeEdit = within(editor).getByRole("textbox", { name: /^Branch prefix/ })
    fireEvent.change(activeEdit, { target: { value: "pending-edit" } })
    fireEvent.change(within(editor).getByRole("textbox", { name: "Add prefixes" }), {
      target: { value: "not-added-yet" },
    })
    check = "failed"
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByText("Added", { exact: true })).toBeVisible()
    expect(activeEdit).toHaveValue("pending-edit")
    const entry = within(editor).getByRole("textbox", { name: "Add prefixes" })
    expect(entry).toHaveValue("not-added-yet")
    expect(within(editor).getByText("GitHub is temporarily unavailable.")).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Check again" })).toBeEnabled()
    check = "recovered"
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(within(editor).queryByText("GitHub is temporarily unavailable.")).not.toBeInTheDocument()
    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(activeEdit).toHaveValue("pending-edit")
    expect(entry).toHaveValue("not-added-yet")
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
    fireEvent.change(entry, { target: { value: "" } })
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeEnabled()
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
  })

  it("retains a confirmed proposal if a subsequent settings read is unavailable", async () => {
    const data = response()
    let created = false
    const replace = vi.fn()
    const close = vi.fn()
    vi.spyOn(window, "open").mockReturnValue({
      closed: false,
      location: { replace },
      close,
    } as unknown as Window)
    const pullRequestUrl = "https://github.com/team/alpha/pull/12"
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        created
          ? Response.json({ error: "GitHub is temporarily unavailable." }, { status: 503 })
          : Response.json(data),
      ),
      http.post("/api/repositories/:id/branch-exclusions", () => {
        created = true
        return Response.json({
          state: "created",
          message: "Review and merge on GitHub.",
          pullRequestUrl,
        })
      }),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
    )

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(
      within(editor).getByRole("link", { name: "Open pull request on GitHub" }),
    ).toHaveAttribute("href", pullRequestUrl)
    expect(within(editor).getByText("docs/")).toBeVisible()
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    await router.settle(() => fireEvent.click(submit))
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    expect(replace).toHaveBeenCalledExactlyOnceWith(pullRequestUrl)
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(within(editor).getByRole("button", { name: "Close" }))
    expect(screen.getByRole("link", { name: "Open pull request on GitHub" })).toHaveAttribute(
      "href",
      pullRequestUrl,
    )
    expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled()
  })

  it.each([401, 403, 404])(
    "revokes the editor when a permission recheck returns HTTP %s",
    async (status) => {
      const data = response()
      let denied = false
      const api = stubHubFetch(
        ...authenticatedWorkspace([data.repository]),
        http.get("/api/repositories/:id/branch-exclusions", () =>
          denied
            ? Response.json({ error: "Repository access is no longer available." }, { status })
            : Response.json({
                ...data,
                permissions: { state: "unknown", detail: "Check GitHub permissions." },
              }),
        ),
      )
      const router = await renderHubFlow(
        api,
        `/settings/branches?repositoryId=${data.repository.id}`,
      )
      const editor = editAndAdd("docs")
      denied = true
      await router.settle(() =>
        fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
      )

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument()
      expect(screen.getByRole("alert")).toBeVisible()
      expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    },
  )

  it("keeps stale drafts visible and offers explicit reload and discard instead of silently adopting a revision", async () => {
    const data = response()
    let changed = false
    let failed = false
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => {
        if (failed)
          return Response.json({ error: "GitHub is temporarily unavailable." }, { status: 503 })
        return Response.json({
          ...data,
          ...(changed
            ? {
                prefixes: ["updated/"],
                revision: "new-default-branch-revision",
                configText: JSON.stringify({ version: 1, hub: { excludedBranches: ["updated/"] } }),
              }
            : {}),
          permissions: { state: "unknown", detail: "Check GitHub permissions." },
        })
      }),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("my-draft")
    fireEvent.click(within(editor).getByRole("button", { name: "Edit fix/" }))
    const activeEdit = within(editor).getByRole("textbox", { name: /^Branch prefix/ })
    fireEvent.change(activeEdit, { target: { value: "keep-editing" } })
    changed = true
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )
    fireEvent.click(within(editor).getByText("Make this change manually"))
    expect(within(editor).queryByRole("button", { name: /^Copy:/ })).not.toBeInTheDocument()
    expect(within(editor).getByText("my-draft/")).toBeVisible()
    expect(within(editor).getByText("Added", { exact: true })).toBeVisible()
    expect(activeEdit).toHaveValue("keep-editing")
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    expect(open).not.toHaveBeenCalled()

    expect(within(editor).getByRole("button", { name: "Reload and discard edits" })).toBeEnabled()
    failed = true
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )

    expect(screen.getByRole("dialog", { name: "Edit branch exclusions" })).toBeVisible()
    expect(within(editor).getByText("my-draft/")).toBeVisible()
    expect(activeEdit).toHaveValue("keep-editing")
    expect(within(editor).queryByRole("button", { name: /^Copy:/ })).not.toBeInTheDocument()
    expect(within(editor).getByRole("button", { name: "Reload and discard edits" })).toBeEnabled()
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it.each(["partial", "uncertain"] as const)(
    "keeps a %s proposal and its branch link in the dialog and then on the saved page",
    async (state) => {
      const data = response()
      const close = vi.fn()
      const replace = vi.fn()
      vi.spyOn(window, "open").mockReturnValue({
        closed: false,
        close,
        location: { replace },
      } as unknown as Window)
      const branchUrl = "https://github.com/team/alpha/tree/replica/branch-exclusions/unique"
      const api = stubHubFetch(
        ...authenticatedWorkspace([data.repository]),
        http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
        http.post("/api/repositories/:id/branch-exclusions", () =>
          Response.json({
            state,
            message: "Check the proposal branch before continuing.",
            branchUrl,
          }),
        ),
      )
      const router = await renderHubFlow(
        api,
        `/settings/branches?repositoryId=${data.repository.id}`,
      )
      const editor = editAndAdd("docs")
      fireEvent.click(within(editor).getByRole("button", { name: "Remove fix/" }))
      await router.settle(() =>
        fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
      )

      expect(
        within(editor).getByRole("link", { name: "Open proposal branch on GitHub" }),
      ).toHaveAttribute("href", branchUrl)
      expect(within(editor).getByText("docs/")).toBeVisible()
      expect(within(editor).getByText("Deleted", { exact: true })).toBeVisible()
      expect(within(editor).getByRole("button", { name: "Edit docs/" })).toBeDisabled()
      expect(within(editor).getByRole("button", { name: "Remove docs/" })).toBeDisabled()
      expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(close).toHaveBeenCalledOnce()
      expect(replace).not.toHaveBeenCalled()
      fireEvent.click(within(editor).getByRole("button", { name: "Close" }))
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Open proposal branch on GitHub" })).toHaveAttribute(
        "href",
        branchUrl,
      )
      expect(screen.getByText("fix/")).toBeVisible()
      expect(screen.queryByText("docs/")).not.toBeInTheDocument()
      const reopen = screen.getByRole("button", { name: "Edit" })
      expect(reopen).toBeEnabled()
      fireEvent.click(reopen)
      const reopened = screen.getByRole("dialog", { name: "Edit branch exclusions" })
      expect(within(reopened).getByText("docs/")).toBeVisible()
      expect(within(reopened).getByText("Deleted", { exact: true })).toBeVisible()
      expect(within(reopened).getByRole("button", { name: "Edit docs/" })).toBeDisabled()
      expect(within(reopened).getByRole("button", { name: "Remove docs/" })).toBeDisabled()
      expect(within(reopened).getByRole("button", { name: "Restore fix/" })).toBeDisabled()
      expect(within(reopened).getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(within(reopened).getByRole("textbox", { name: "Add prefixes" })).toBeDisabled()
      expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    },
  )

  it.each(["network", "interrupted body", "invalid response", "untrusted URL", "server failure"])(
    "keeps a mutation %s uncertain without retrying or navigating to an untrusted target",
    async (failure) => {
      const data = response()
      const replace = vi.fn()
      const close = vi.fn()
      vi.spyOn(window, "open").mockReturnValue({
        closed: false,
        close,
        location: { replace },
      } as unknown as Window)
      const api = stubHubFetch(
        ...authenticatedWorkspace([data.repository]),
        http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
        http.post("/api/repositories/:id/branch-exclusions", () => {
          if (failure === "network") return Response.error()
          if (failure === "interrupted body")
            return new Response(
              new ReadableStream({
                start(controller) {
                  controller.error(new TypeError("Connection closed while reading the response."))
                },
              }),
            )
          if (failure === "invalid response") return Response.json({ unexpected: true })
          if (failure === "server failure")
            return Response.json({ error: "GitHub did not respond." }, { status: 503 })
          return Response.json({
            state: "created",
            message: "Created.",
            pullRequestUrl: "https://github.com.evil.example/team/alpha/pull/12",
          })
        }),
      )
      const router = await renderHubFlow(
        api,
        `/settings/branches?repositoryId=${data.repository.id}`,
      )
      const editor = editAndAdd("docs")
      await router.settle(() =>
        fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
      )

      expect(within(editor).getByRole("status")).toHaveTextContent(/could not confirm/i)
      expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(within(editor).queryByRole("link", { name: /Open .* on GitHub/ })).toBeNull()
      expect(replace).not.toHaveBeenCalled()
      fireEvent.click(within(editor).getByRole("button", { name: "Close" }))
      expect(screen.getByRole("status")).toHaveTextContent(/could not confirm/i)
      expect(screen.getByRole("button", { name: "Edit" })).toBeEnabled()
      expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    },
  )

  it("shows a known rejection, closes the placeholder, and keeps the editor draft editable", async () => {
    const data = response()
    const close = vi.fn()
    vi.spyOn(window, "open").mockReturnValue({ closed: false, close } as unknown as Window)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      http.post("/api/repositories/:id/branch-exclusions", () =>
        Response.json({ error: "GitHub rejected the proposal." }, { status: 422 }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
    )

    expect(within(editor).getByRole("alert")).toHaveTextContent("GitHub rejected the proposal.")
    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Edit docs/" })).toBeEnabled()
    expect(within(editor).getByRole("button", { name: "Cancel" })).toBeEnabled()
    expect(close).toHaveBeenCalledOnce()
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
  })

  it("keeps a proposal draft editable when the server confirms no writes started", async () => {
    const data = response()
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      http.post("/api/repositories/:id/branch-exclusions", () =>
        Response.json(
          {
            code: "proposal_not_started",
            error: "Hub could not prepare the proposal. No GitHub changes were made. Try again.",
          },
          { status: 503 },
        ),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
    )

    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeEnabled()
    expect(within(editor).getByRole("alert")).toHaveTextContent("No GitHub changes were made.")
    expect(within(editor).queryByText(/could not confirm/i)).not.toBeInTheDocument()
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
  })

  it.each([
    {
      status: 403,
      code: "permissions_missing",
      title: "GitHub permissions need attention",
    },
    {
      status: 503,
      code: "permissions_unknown",
      title: "Could not check GitHub permissions",
    },
  ])("keeps a confirmed pre-write $code failure recoverable", async ({ status, code, title }) => {
    const data = response()
    let recovered = false
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        Response.json({
          ...data,
          permissions: recovered
            ? data.permissions
            : { state: "available", detail: "Write access is available." },
        }),
      ),
      http.post("/api/repositories/:id/branch-exclusions", () =>
        Response.json(
          { code, error: "GitHub permissions could not be verified before writing." },
          { status },
        ),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
    )

    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(
      within(editor).getByText("GitHub permissions could not be verified before writing."),
    ).toBeVisible()
    expect(within(editor).queryByText(/could not confirm/i)).not.toBeInTheDocument()
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
    expect(screen.getByText(title)).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Check again" })).toBeEnabled()

    recovered = true
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )

    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeEnabled()
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
  })

  it("keeps the draft but disables copying and submission after an invalid-configuration recheck", async () => {
    const data = response()
    data.permissions = { state: "unknown", detail: "Check GitHub permissions." }
    let invalid = false
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        invalid
          ? Response.json(
              {
                code: "invalid_configuration",
                error: "Repair the current repository configuration before editing.",
              },
              { status: 422 },
            )
          : Response.json(data),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    invalid = true
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Check again" })),
    )
    fireEvent.click(within(editor).getByText("Make this change manually"))

    expect(within(editor).getByText("docs/")).toBeVisible()
    expect(within(editor).getByRole("button", { name: "Create pull request" })).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Reload and discard edits" })).toBeEnabled()
    expect(
      within(editor).queryByRole("button", { name: "Copy: Proposed .github/replica.json" }),
    ).not.toBeInTheDocument()
    expect(
      within(editor).getByText("Fix the draft before copying the configuration."),
    ).toBeVisible()
    fireEvent.submit(
      within(editor).getByRole("button", { name: "Create pull request" }).closest("form")!,
    )
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
  })

  it("blocks a revision-conflicted draft even when revalidation still returns its original revision", async () => {
    const data = response()
    vi.spyOn(window, "open").mockReturnValue(null)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      http.post("/api/repositories/:id/branch-exclusions", () =>
        Response.json({ error: "The default branch changed." }, { status: 409 }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    const editor = editAndAdd("docs")
    await router.settle(() =>
      fireEvent.click(within(editor).getByRole("button", { name: "Create pull request" })),
    )

    expect(within(editor).getByText("docs/")).toBeVisible()
    const submit = within(editor).getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    expect(within(editor).getByRole("button", { name: "Reload and discard edits" })).toBeEnabled()
    fireEvent.submit(submit.closest("form")!)
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
  })

  it("does not display settings returned for another repository", async () => {
    const data = response()
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        Response.json({
          ...data,
          repository: { ...data.repository, id: "22222222-2222-4222-8222-222222222222" },
        }),
      ),
    )
    await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)

    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toBeVisible()
  })
})
