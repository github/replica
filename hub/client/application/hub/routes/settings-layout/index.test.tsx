import { fireEvent, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { http, stubHubFetch } from "@/test/stub-hub-fetch"

import { authenticatedWorkspace } from "../fixtures/authenticated-workspace"
import { renderHubFlow } from "../fixtures/render-hub-flow"

describe("SettingsLayout()", () => {
  it("opens a deep-linked section as a Settings page that leads back to all settings", async () => {
    const repository = {
      id: "11111111-1111-4111-8111-111111111111",
      nameWithOwner: "team/alpha",
      defaultBranch: "main",
    }
    const api = stubHubFetch(
      ...authenticatedWorkspace([repository], { administerHub: true }),
      http.get("/api/administrators", () =>
        Response.json({ administrators: [], nextCursor: null }),
      ),
    )
    const router = await renderHubFlow(
      api,
      `/settings/administrators?repositoryId=${repository.id}`,
    )

    expect(screen.getByRole("heading", { name: "Hub administrators" })).toBeVisible()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Prototypes" })).toHaveAttribute(
      "href",
      `/repositories/${repository.id}`,
    )
    // Narrow screens hide the section list while a section is open.
    const hiddenSections = screen.getByLabelText("Settings sections")
    expect(hiddenSections).not.toBeVisible()
    expect(within(hiddenSections).getByText("Hub administrators").closest("a")).toHaveAttribute(
      "aria-current",
      "page",
    )

    await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "All settings" })))
    expect(router.state.location.pathname + router.state.location.search).toBe(
      `/settings?repositoryId=${repository.id}`,
    )
    const sections = screen.getByRole("navigation", { name: "Settings sections" })
    expect(within(sections).getByRole("link", { name: "Hub administrators" })).not.toHaveAttribute(
      "aria-current",
    )
    expect(screen.queryByRole("heading", { name: "Hub administrators" })).not.toBeInTheDocument()
  })

  it("moves between sections as ordinary history entries", async () => {
    const api = stubHubFetch(
      ...authenticatedWorkspace([], { administerHub: true, publicSharingSettingsAvailable: true }),
      http.get("/api/product/sharing-settings", () =>
        Response.json({ enabled: true, canAdminister: true, activeLinkCount: 0 }),
      ),
      http.get("/api/administrators", () =>
        Response.json({ administrators: [], nextCursor: null }),
      ),
    )
    const router = await renderHubFlow(api, "/welcome")

    await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Settings" })))
    expect(router.state.location.pathname).toBe("/settings")
    await router.settle(() =>
      fireEvent.click(
        within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("link", {
          name: "Public sharing",
        }),
      ),
    )
    expect(screen.getByRole("heading", { name: "Public sharing is enabled" })).toBeVisible()
    await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "All settings" })))
    await router.settle(() =>
      fireEvent.click(
        within(screen.getByRole("navigation", { name: "Settings sections" })).getByRole("link", {
          name: "Hub administrators",
        }),
      ),
    )
    expect(router.state.location.pathname).toBe("/settings/administrators")

    await router.go(-1)
    expect(router.state.location.pathname).toBe("/settings")
    expect(screen.getByRole("navigation", { name: "Settings sections" })).toBeVisible()
    await router.go(-1)
    expect(router.state.location.pathname).toBe("/settings/sharing")
    expect(screen.getByRole("heading", { name: "Public sharing is enabled" })).toBeVisible()
    await router.go(-2)
    expect(router.state.location.pathname).toBe("/welcome")
    expect(screen.getByRole("heading", { name: "Getting started with Replica" })).toBeVisible()
  })

  it("opens the first section on wide screens without adding Settings to history", async () => {
    const wideQuery = "(min-width: 64rem)"
    const matchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, "matchMedia").mockImplementation((query) =>
      query === wideQuery ? { ...matchMedia(query), matches: true } : matchMedia(query),
    )
    const api = stubHubFetch(...authenticatedWorkspace([], { administerHub: true }))
    const router = await renderHubFlow(api, "/welcome")

    await router.settle(() => fireEvent.click(screen.getByRole("link", { name: "Settings" })))
    expect(router.state.location.pathname).toBe("/settings/appearance")
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeVisible()

    await router.go(-1)
    expect(router.state.location.pathname).toBe("/welcome")
  })

  it("lists the sections at /settings however the URL is cased", async () => {
    const api = stubHubFetch(...authenticatedWorkspace([]))
    await renderHubFlow(api, "/Settings")

    const sections = screen.getByRole("navigation", { name: "Settings sections" })
    expect(sections).toBeVisible()
    expect(within(sections).getByRole("link", { name: "Appearance" })).toBeVisible()
    // Role queries skip hidden content, so the closed section area offers no way back.
    expect(screen.queryByRole("link", { name: "All settings" })).not.toBeInTheDocument()
  })

  it("applies the theme chosen in Appearance", async () => {
    const api = stubHubFetch(...authenticatedWorkspace([]))
    await renderHubFlow(api, "/settings/appearance")

    fireEvent.click(screen.getByRole("radio", { name: "Dark" }))

    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
  })
})
