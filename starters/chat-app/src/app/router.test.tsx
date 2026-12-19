import "@testing-library/jest-dom/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createMemoryHistory } from "@tanstack/history"
import { RouterProvider } from "@tanstack/react-router"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { createAppRouter } from "./router"
import { notFoundPageConfig } from "./not-found-page"

const defaultFeedbackUrl = notFoundPageConfig.feedbackUrl
const missingPageHeading = "This page isn't built in the prototype yet"

describe("createAppRouter()", () => {
  // The scene route loads its page and both surfaces lazily; load them once up front so a cold
  // first render doesn't race the default one-second findBy timeout.
  beforeAll(async () => {
    await Promise.all([
      import("@routes/scene/scene-route-page"),
      import("@platforms/slack"),
      import("@platforms/teams"),
    ])
  }, 30_000)

  afterEach(() => {
    cleanup()
    notFoundPageConfig.feedbackUrl = defaultFeedbackUrl
  })

  it("lists scenes by platform on the start page and opens one", async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/"] }))
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole("heading", { name: "Chat app prototypes" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Slack" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Microsoft Teams" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("link", { name: "App card with a dialog" }))
    expect(
      await screen.findByRole("heading", { name: "App card with a dialog" }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/teams/welcome")
  })

  it.each([
    ["/slack/welcome", "App message with a modal"],
    ["/teams/welcome", "App card with a dialog"],
  ])("renders the scene at %s", async (path, heading) => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole("heading", { name: heading })).toBeInTheDocument()
  })

  it.each(["/missing", "/slack/missing", "/discord/welcome", "/slack/welcome/missing"])(
    "renders the fallback for a direct visit to %s",
    async (path) => {
      notFoundPageConfig.feedbackUrl = ""
      const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
      render(<RouterProvider router={router} />)

      expect(await screen.findByRole("heading", { name: missingPageHeading })).toBeInTheDocument()

      fireEvent.click(screen.getByRole("link", { name: "Go to start" }))
      expect(
        await screen.findByRole("heading", { name: "Chat app prototypes" }),
      ).toBeInTheDocument()
    },
  )

  it("returns to the previous page from the fallback", async () => {
    const router = createAppRouter(createMemoryHistory({ initialEntries: ["/slack/welcome"] }))
    render(<RouterProvider router={router} />)
    await screen.findByRole("heading", { name: "App message with a modal" })

    await act(async () => {
      await router.navigate({ href: "/missing" })
    })
    await screen.findByRole("heading", { name: missingPageHeading })

    fireEvent.click(screen.getByRole("button", { name: "Back" }))
    expect(
      await screen.findByRole("heading", { name: "App message with a modal" }),
    ).toBeInTheDocument()
  })

  it("opens a native section fragment on the start page instead of the missing-page fallback", async () => {
    window.history.replaceState({}, "", "/#contents")
    const router = createAppRouter()
    render(<RouterProvider router={router} />)

    expect(await screen.findByRole("heading", { name: "Chat app prototypes" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: missingPageHeading })).not.toBeInTheDocument()
    expect(router.state.location.hash).toBe("contents")
    router.history.destroy()
    window.history.replaceState({}, "", "/")
  })
})
