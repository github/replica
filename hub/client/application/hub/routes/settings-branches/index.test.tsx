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
    workflow: { state: "configured", detail: "Build workflow is configured." },
  }
}

describe("SettingsBranches()", () => {
  it("opens in the shared Settings layout and refreshes permission checks without discarding edits", async () => {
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
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "docs/" } })
    fireEvent.click(screen.getByRole("button", { name: /permissions/i }))
    available = true
    await router.settle(() => fireEvent.click(screen.getByRole("button", { name: "Check again" })))
    fireEvent.click(screen.getByRole("button", { name: "Close permission help" }))

    expect(screen.getByRole("textbox")).toHaveValue("docs/")
    expect(screen.getByRole("button", { name: "Create pull request" })).toBeEnabled()
    expect(api.requests.filter(({ url }) => new URL(url).pathname === path)).toHaveLength(2)
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it("submits prefixes with their revision once and opens only the confirmed pull request", async () => {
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
    expect(open).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " docs/ \n chore/" } })
    const submit = screen.getByRole("button", { name: "Create pull request" })
    fireEvent.click(submit)
    fireEvent.click(submit)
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

    expect(screen.getByRole("link", { name: "Open pull request on GitHub" })).toHaveAttribute(
      "href",
      pullRequestUrl,
    )
    expect(replace).toHaveBeenCalledExactlyOnceWith(pullRequestUrl)
    expect(close).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Create pull request" })).toBeDisabled()
  })

  it("keeps a stale draft visible but blocks submitting and copying it against a newer revision", async () => {
    const data = response()
    let revision = data.revision
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () =>
        Response.json({
          ...data,
          revision,
          permissions: { state: "unknown", detail: "Check GitHub permissions." },
        }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "my-draft/" } })
    fireEvent.click(screen.getByRole("button", { name: /permissions/i }))
    revision = "new-default-branch-revision"
    await router.settle(() => fireEvent.click(screen.getByRole("button", { name: "Check again" })))
    const help = screen.getByRole("dialog")
    fireEvent.click(within(help).getByText("Make this change manually"))
    expect(within(help).queryByRole("button", { name: /^Copy:/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Close permission help" }))

    expect(screen.getByRole("textbox")).toHaveValue("my-draft/")
    expect(screen.getByRole("textbox")).toBeEnabled()
    expect(screen.getByRole("alert")).toHaveTextContent(/reload/i)
    const submit = screen.getByRole("button", { name: "Create pull request" })
    expect(submit).toBeDisabled()
    fireEvent.submit(submit.closest("form")!)
    expect(api.requests.every(({ method }) => method === "GET")).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it("keeps a partial proposal branch visible and prevents a duplicate proposal", async () => {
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
        Response.json({ state: "partial", message: "Open a pull request manually.", branchUrl }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "docs/" } })
    await router.settle(() =>
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" })),
    )

    expect(screen.getByRole("link", { name: "Open proposal branch on GitHub" })).toHaveAttribute(
      "href",
      branchUrl,
    )
    expect(screen.getByRole("button", { name: "Create pull request" })).toBeDisabled()
    expect(close).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()
    expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
  })

  it.each(["network", "interrupted body", "invalid response", "untrusted URL", "server failure"])(
    "treats a mutation %s as uncertain without retrying or navigating to an untrusted target",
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
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "docs/" } })
      await router.settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Create pull request" })),
      )

      expect(screen.getByRole("status")).toHaveTextContent(/could not confirm/i)
      expect(screen.getByRole("button", { name: "Create pull request" })).toBeDisabled()
      expect(screen.queryByRole("link", { name: /Open .* on GitHub/ })).not.toBeInTheDocument()
      expect(replace).not.toHaveBeenCalled()
      expect(api.requests.filter(({ method }) => method === "POST")).toHaveLength(1)
    },
  )

  it("shows a known rejection, closes the placeholder, and keeps the draft editable", async () => {
    const data = response()
    const close = vi.fn()
    vi.spyOn(window, "open").mockReturnValue({ closed: false, close } as unknown as Window)
    const api = stubHubFetch(
      ...authenticatedWorkspace([data.repository]),
      http.get("/api/repositories/:id/branch-exclusions", () => Response.json(data)),
      http.post("/api/repositories/:id/branch-exclusions", () =>
        Response.json({ error: "The default branch changed. Reload settings." }, { status: 409 }),
      ),
    )
    const router = await renderHubFlow(api, `/settings/branches?repositoryId=${data.repository.id}`)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "docs/" } })
    await router.settle(() =>
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" })),
    )

    expect(screen.getByRole("alert")).toHaveTextContent("The default branch changed.")
    expect(screen.getByRole("textbox")).toHaveValue("docs/")
    expect(screen.getByRole("textbox")).toBeEnabled()
    expect(close).toHaveBeenCalledOnce()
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

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toBeVisible()
  })
})
