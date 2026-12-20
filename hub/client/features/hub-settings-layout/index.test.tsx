import { LinkIcon, PaintbrushIcon, ShieldCheckIcon } from "@primer/octicons-react"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { HubSettingsLayout } from "."
import type { HubSettingsLayoutData } from "./types"

function layoutData(overrides: Partial<HubSettingsLayoutData> = {}): HubSettingsLayoutData {
  return {
    title: "Settings",
    backLabel: "All settings",
    backPath: "/settings?repositoryId=2001",
    navigationLabel: "Settings sections",
    opensPageLabel: "opens a full page",
    groups: [
      {
        label: "Personal",
        items: [
          {
            section: "appearance",
            label: "Appearance",
            path: "/settings/appearance",
            icon: PaintbrushIcon,
          },
          {
            section: "canvas",
            label: "Canvas connections",
            path: "/canvas/connections",
            icon: LinkIcon,
          },
        ],
      },
      {
        label: "Administration",
        items: [
          {
            section: "audit",
            label: "Security audit",
            path: "/settings/audit?scope=hub",
            icon: ShieldCheckIcon,
            opensPage: true,
          },
        ],
      },
    ],
    selectedSection: null,
    view: "list",
    ...overrides,
  }
}

describe("HubSettingsLayout()", () => {
  it("lists sections in labelled groups on the page and marks only the selected one current", () => {
    render(
      <HubSettingsLayout data={layoutData({ selectedSection: "canvas" })}>
        <h1>Canvas connections</h1>
      </HubSettingsLayout>,
    )

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    const sections = screen.getByRole("navigation", { name: "Settings sections" })
    expect(screen.getByRole("heading", { name: "Settings", level: 2 })).toBeVisible()
    expect(
      within(within(sections).getByRole("list", { name: "Personal" }))
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Appearance", "Canvas connections"])
    expect(
      within(within(sections).getByRole("list", { name: "Administration" })).getByRole("link"),
    ).toHaveAccessibleName("Security audit, opens a full page")
    expect(within(sections).getByRole("link", { name: "Canvas connections" })).toHaveAttribute(
      "aria-current",
      "page",
    )
    expect(within(sections).getByRole("link", { name: "Appearance" })).not.toHaveAttribute(
      "aria-current",
    )
  })

  it("keeps every section an ordinary link and announces the ones that open a full page", () => {
    const { container } = render(<HubSettingsLayout data={layoutData()} />)
    const prevented: boolean[] = []
    container.addEventListener("click", (event) => {
      prevented.push(event.defaultPrevented)
      event.preventDefault()
    })

    const appearance = screen.getByRole("link", { name: "Appearance" })
    const audit = screen.getByRole("link", { name: "Security audit, opens a full page" })
    expect(appearance).toHaveAttribute("href", "/settings/appearance")
    expect(audit).toHaveAttribute("href", "/settings/audit?scope=hub")
    fireEvent.click(appearance)
    fireEvent.click(audit)
    expect(prevented).toEqual([false, false])
  })

  it("shows only the section list or the open section with a link back to all settings on narrow screens", () => {
    const { rerender } = render(
      <HubSettingsLayout data={layoutData()}>
        <h1>Appearance</h1>
      </HubSettingsLayout>,
    )
    expect(screen.getByRole("link", { name: "Appearance" })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Appearance" })).not.toBeInTheDocument()

    rerender(
      <HubSettingsLayout data={layoutData({ selectedSection: "appearance", view: "section" })}>
        <h1>Appearance</h1>
      </HubSettingsLayout>,
    )
    expect(screen.getByRole("heading", { name: "Appearance" })).toBeVisible()
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "All settings" })).toHaveAttribute(
      "href",
      "/settings?repositoryId=2001",
    )
  })
})
