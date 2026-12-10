import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { PrototypeWorkspaceHeader } from "."
import story from "./stories"

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe("PrototypeWorkspaceHeader()", () => {
  it("keeps author identity in the normal prototype header", () => {
    render(
      <HubThemeProvider>
        <PrototypeWorkspaceHeader {...story.args} />
      </HubThemeProvider>,
    )
    expect(screen.getByRole("link", { name: "By @octocat" })).toHaveAttribute(
      "href",
      "https://github.com/octocat",
    )
  })

  it("keeps the current option settings on the History link", () => {
    window.history.replaceState(null, "", "/?rc.page.title=%22Configured%22")
    try {
      render(
        <HubThemeProvider>
          <PrototypeWorkspaceHeader {...story.args} />
        </HubThemeProvider>,
      )
      fireEvent.click(screen.getByRole("button", { name: "More actions" }))
      expect(screen.getByRole("menuitem", { name: "History" })).toHaveAttribute(
        "href",
        "/repositories/2001/prototypes/1/builds?rc.page.title=%22Configured%22",
      )
    } finally {
      window.history.replaceState(null, "", "/")
    }
  })

  it("names each Build option with its status while showing only progress or failure icons", () => {
    render(
      <HubThemeProvider>
        <PrototypeWorkspaceHeader
          {...story.args}
          data={{
            ...story.args.data,
            buildOptions: [
              {
                number: 1,
                label: "v1",
                path: "?build=1",
                state: "successful",
                stateLabel: "Successful",
              },
              { number: 2, label: "v2", path: null, state: "queued", stateLabel: "Queued" },
              { number: 3, label: "v3", path: null, state: "running", stateLabel: "Running" },
              { number: 4, label: "v4", path: null, state: "failed", stateLabel: "Failed" },
              { number: 5, label: "v5", path: null, state: "superseded", stateLabel: "Superseded" },
              { number: 6, label: "v6", path: "?build=6", state: "successful" },
            ],
          }}
        />
      </HubThemeProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: /Choose build/ }))
    const menu = screen.getByRole("menu", { name: /Choose build/ })
    for (const name of [
      "v1, Successful",
      "v2, Queued",
      "v3, Running",
      "v4, Failed",
      "v5, Superseded",
      "v6",
    ]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument()
    }
    expect(
      within(menu).queryByText("Failed", { selector: ".review-shell__build-status" }),
    ).not.toBeInTheDocument()
    expect(
      within(menu).getByRole("menuitem", { name: "v3, Running" }).querySelector(
        '[data-component="Spinner"]',
      ),
    ).not.toBeNull()
    expect(
      within(menu).getByRole("menuitem", { name: "v4, Failed" }).querySelector("svg"),
    ).not.toBeNull()
    expect(
      within(menu)      .getByRole("menuitem", { name: "v1, Successful" }).querySelector(
        '[data-component="Spinner"], svg',
      ),
    ).toBeNull()
  })

  it("does not announce an unavailable latest Build as the current page", () => {
    render(
      <HubThemeProvider>
        <PrototypeWorkspaceHeader
          {...story.args}
          data={{
            ...story.args.data,
            selectedBuild: undefined,
            selectedBuildNumber: undefined,
            latestBuild: { number: 2, state: "running", stateLabel: "Running" },
            buildOptions: [
              { number: 2, label: "v2", path: null, state: "running", stateLabel: "Running" },
              { number: 1, label: "v1", path: null, state: "failed", stateLabel: "Failed" },
            ],
          }}
        />
      </HubThemeProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: /Choose build/ }))
    const menu = screen.getByRole("menu", { name: /Choose build/ })
    const running = within(menu).getByRole("menuitem", { name: /v2.*Running/ })
    const failed = within(menu).getByRole("menuitem", { name: /v1.*Failed/ })

    expect(running).toHaveAttribute("aria-disabled", "true")
    expect(failed).toHaveAttribute("aria-disabled", "true")
    expect(running).not.toHaveAttribute("aria-current")
    expect(failed).not.toHaveAttribute("aria-current")
  })

  it("announces the selected successful Build as the current page", () => {
    render(
      <HubThemeProvider>
        <PrototypeWorkspaceHeader {...story.args} />
      </HubThemeProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Choose build, v1" }))
    expect(screen.getByRole("menuitem", { name: /v1.*Successful/ })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })

  it("activates the native Build link once when Space is pressed", () => {
    const path = "/repositories/2001/prototypes/1?build=2"
    render(
      <HubThemeProvider>
        <PrototypeWorkspaceHeader
          {...story.args}
          data={{
            ...story.args.data,
            buildOptions: [
              ...story.args.data.buildOptions,
              { number: 2, label: "v2", path, state: "successful" },
            ],
          }}
        />
      </HubThemeProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: "Choose build, v1" }))
    const option = screen.getByRole("menuitem", { name: "v2" })
    const link = option instanceof HTMLAnchorElement ? option : option.querySelector("a")!
    const click = vi.fn((event: MouseEvent) => event.preventDefault())
    link.addEventListener("click", click)
    option.focus()
    expect(option).toHaveFocus()

    const space = createEvent.keyDown(option, { key: " ", code: "Space" })
    fireEvent(option, space)

    expect(space.defaultPrevented).toBe(true)
    expect(link).toHaveAttribute("href", path)
    expect(click).toHaveBeenCalledOnce()
  })

  it("dismisses Build choices for an ordinary link while preserving modified clicks and bubbling", async () => {
    const path = "/repositories/2001/prototypes/1?build=2"
    const delegatedClick = vi.fn<(prevented: boolean) => void>()
    render(
      <div
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("a")) {
            delegatedClick(event.defaultPrevented)
            event.preventDefault()
          }
        }}
      >
        <HubThemeProvider>
          <PrototypeWorkspaceHeader
            {...story.args}
            data={{
              ...story.args.data,
              buildOptions: [
                ...story.args.data.buildOptions,
                { number: 2, label: "v2", path, state: "successful" },
              ],
            }}
          />
        </HubThemeProvider>
      </div>,
    )
    const trigger = screen.getByRole("button", { name: "Choose build, v1" })
    fireEvent.click(trigger)
    const option = screen.getByRole("menuitem", { name: "v2" })
    const link = option instanceof HTMLAnchorElement ? option : option.querySelector("a")
    if (!link) throw new Error("The Build option has no native link.")
    expect(link).toHaveAttribute("href", path)

    fireEvent.click(link, { ctrlKey: true })
    expect(delegatedClick).toHaveBeenCalledExactlyOnceWith(false)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(link)

    expect(delegatedClick).toHaveBeenCalledTimes(2)
    expect(delegatedClick).toHaveBeenLastCalledWith(false)
    await waitFor(() => {
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(trigger).toHaveFocus()
    })
    expect(screen.queryByRole("menu", { name: "Choose build" })).not.toBeInTheDocument()
  })
})
