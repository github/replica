import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { beforeAll, describe, expect, it } from "vitest"

import { HubThemeProvider as ThemeProvider } from "@components/hub-theme-provider"

import { AllControlsExample } from "."

beforeAll(() => {
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: { configurable: true, value() {} },
    hidePopover: { configurable: true, value() {} },
  })
})

describe("AllControlsExample()", () => {
  it("renders all eleven types and applies every control to the live page", async () => {
    render(
      <ThemeProvider colorMode="auto">
        <AllControlsExample />
      </ThemeProvider>,
    )
    let panel = within(screen.getByRole("complementary", { name: "Options" }))
    const page = within(screen.getByRole("region", { name: "Live example page" }))
    fireEvent.click(panel.getByRole("button", { name: "Reset all options" }))
    expect(page.getAllByRole("article")).toHaveLength(3)
    const contentGroup = panel.getByRole("group", { name: "Content" })
    for (const name of ["Title", "Description"]) {
      const field = panel.getByRole("textbox", { name })
      expect(contentGroup).not.toContainElement(field)
      expect(field.compareDocumentPosition(contentGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    }

    fireEvent.change(panel.getByRole("textbox", { name: "Title" }), {
      target: { value: "My notes" },
    })
    fireEvent.change(panel.getByRole("textbox", { name: "Description" }), {
      target: { value: "Updated description" },
    })
    fireEvent.change(panel.getByRole("spinbutton", { name: "Item count" }), {
      target: { value: "2" },
    })
    await waitFor(() => {
      expect(page.getByRole("heading", { name: "My notes" })).toBeInTheDocument()
      expect(page.getByText("Updated description")).toBeInTheDocument()
      expect(page.getAllByRole("article")).toHaveLength(2)
    })
    fireEvent.click(
      panel.getByRole("button", {
        name: "Presentation of the notes in each card Detailed descriptions of each note",
      }),
    )
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Short summaries of each note" }))
    await waitFor(() => expect(page.getAllByText("A short note to explore.")).toHaveLength(2))
    fireEvent.click(
      panel.getByRole("button", {
        name: "Presentation of the notes in each card Short summaries of each note",
      }),
    )
    fireEvent.click(
      screen.getByRole("menuitemradio", { name: "Detailed descriptions of each note" }),
    )
    await waitFor(() =>
      expect(
        page.getAllByText("Try changing the content, layout, density, and color."),
      ).toHaveLength(2),
    )
    fireEvent.click(panel.getByRole("checkbox", { name: "Show description" }))
    fireEvent.click(panel.getByRole("checkbox", { name: "Badges" }))
    fireEvent.click(panel.getByRole("checkbox", { name: "Notes" }))
    await waitFor(() => {
      expect(page.queryByText("Updated description")).not.toBeInTheDocument()
      expect(page.queryByText("Ready to explore")).not.toBeInTheDocument()
      expect(
        page.queryAllByText("Try changing the content, layout, density, and color."),
      ).toHaveLength(0)
    })
    fireEvent.click(panel.getByRole("button", { name: "Layout List" }))
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Grid" }))
    fireEvent.click(panel.getByRole("radio", { name: "Center" }))
    fireEvent.click(panel.getByRole("button", { name: "Compact" }))
    fireEvent.change(panel.getByRole("slider", { name: "Card opacity" }), {
      target: { value: "0.5" },
    })
    fireEvent.change(panel.getByLabelText("Accent color"), { target: { value: "#ff0000" } })
    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Live example page" })).toHaveStyle({
        textAlign: "center",
      })
      const card = page.getAllByRole("article")[0]
      if (!card) throw new Error("The example must render a note.")
      expect(card).toHaveStyle({ opacity: "0.5", borderColor: "#ff0000" })
      expect(card.parentElement).toHaveAttribute("data-layout", "Grid")
      expect(card.parentElement).toHaveAttribute("data-density", "Compact")
    })
    fireEvent.click(panel.getByRole("button", { name: "Shuffle notes" }))
    await waitFor(() => expect(page.getByText("Notes shuffled: 1")).toBeInTheDocument())
    fireEvent.click(page.getByRole("button", { name: "Shuffle from the page" }))
    expect(page.getByText("Notes shuffled: 2")).toBeInTheDocument()

    fireEvent.click(panel.getByRole("button", { name: "Collapse Content" }))
    expect(panel.getByRole("textbox", { name: "Title" })).toBeVisible()
    expect(panel.getByRole("textbox", { name: "Description" })).toBeVisible()
    expect(panel.getByRole("spinbutton", { name: "Item count", hidden: true })).not.toBeVisible()
    fireEvent.click(panel.getByRole("button", { name: "Collapse options" }))
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    expect(screen.queryByRole("complementary", { name: "Options" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    panel = within(screen.getByRole("complementary", { name: "Options" }))
    fireEvent.click(panel.getByRole("button", { name: "Expand options" }))
    expect(panel.getByLabelText("Title")).toBeVisible()
    expect(panel.getByLabelText("Item count")).not.toBeVisible()
    expect(page.getByRole("heading", { name: "My notes" })).toBeInTheDocument()
    fireEvent.click(panel.getByRole("button", { name: "Expand Content" }))
    fireEvent.click(panel.getByRole("button", { name: "Reset all options" }))
    await waitFor(() => {
      expect(page.getByRole("heading", { name: "Field notes" })).toBeInTheDocument()
      expect(page.getAllByRole("article")).toHaveLength(3)
      expect(page.getByText("Notes shuffled: 0")).toBeInTheDocument()
      expect(panel.getByRole("checkbox", { name: "Show description" })).toBeChecked()
      expect(panel.getByRole("checkbox", { name: "Badges" })).toBeChecked()
      expect(panel.getByRole("checkbox", { name: "Notes" })).toBeChecked()
      expect(panel.getByRole("button", { name: "Layout List" })).toBeInTheDocument()
      expect(
        panel.getByRole("button", {
          name: "Presentation of the notes in each card Detailed descriptions of each note",
        }),
      ).toBeInTheDocument()
      expect(panel.getByRole("radio", { name: "Left" })).toBeChecked()
      expect(panel.getByRole("button", { name: "Comfortable" })).toHaveAttribute(
        "aria-pressed",
        "true",
      )
      expect(panel.getByRole("slider", { name: "Card opacity" })).toHaveValue("1")
      expect(panel.getByLabelText("Accent color")).toHaveValue("#336699")
    })
  })
})
