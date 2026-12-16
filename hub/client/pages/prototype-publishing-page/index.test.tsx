import { ThemeProvider } from "@primer/react-brand"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { PrototypePublishingPage } from "."
import story, { ServiceNotSetUp } from "./stories"

describe("PrototypePublishingPage()", () => {
  it("reports the repository and requested position when a switch changes", async () => {
    const onToggle = vi.fn()
    render(
      <ThemeProvider>
        <PrototypePublishingPage data={story.args.data} onToggle={onToggle} />
      </ThemeProvider>,
    )
    const off = screen.getByRole("switch", { name: "Publish Builds from github/empty" })
    const on = screen.getByRole("switch", { name: "Publish Builds from github/prototype" })
    expect(off).not.toBeChecked()
    expect(on).toBeChecked()
    expect(off).toHaveAccessibleDescription("No published Builds yet")

    await userEvent.click(off.closest("label")!)
    await userEvent.click(on.closest("label")!)

    expect(onToggle.mock.calls).toEqual([
      ["00000000-0000-4000-8000-000000000101", true],
      ["00000000-0000-4000-8000-000000000102", false],
    ])
  })

  it("explains that publishing is not set up instead of offering switches", () => {
    render(
      <ThemeProvider>
        <PrototypePublishingPage data={ServiceNotSetUp.args!.data!} onToggle={vi.fn()} />
      </ThemeProvider>,
    )
    expect(
      screen.getByRole("heading", { name: "The private prototype service is not set up" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("switch")).not.toBeInTheDocument()
  })
})
