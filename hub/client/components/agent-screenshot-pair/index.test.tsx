import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { AgentScreenshotPair } from "."

describe("AgentScreenshotPair()", () => {
  it("shows both screenshots when Hub stores them as the same image", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {})

    render(<AgentScreenshotPair before="/same.png" after="/same.png" label="Checkout, Build 12" />)

    expect(screen.getAllByRole("img")).toHaveLength(2)
    expect(consoleError).not.toHaveBeenCalled()
  })
  it("lazy loads each screenshot and links it to the full image", () => {
    render(
      <AgentScreenshotPair before="/before.png" after="/after.png" label="Checkout, Build 12" />,
    )

    const before = screen.getByRole("img", { name: "Before screenshot of Checkout, Build 12" })
    const after = screen.getByRole("img", { name: "After screenshot of Checkout, Build 12" })

    expect(before).toHaveAttribute("loading", "lazy")
    expect(after).toHaveAttribute("loading", "lazy")
    expect(before.closest("a")).toHaveAttribute("href", "/before.png")
    expect(after.closest("a")).toHaveAttribute("target", "_blank")
  })

  it("explains when Hub no longer serves a screenshot", () => {
    render(
      <AgentScreenshotPair before="/before.png" after="/after.png" label="Checkout, Build 12" />,
    )

    fireEvent.error(screen.getByRole("img", { name: /^Before screenshot/ }))

    expect(screen.getByText("This screenshot is no longer available.")).toBeVisible()
    expect(screen.queryByRole("img", { name: /^Before screenshot/ })).not.toBeInTheDocument()
    expect(screen.getByRole("img", { name: /^After screenshot/ })).toBeVisible()
  })

  it("tries a replacement image after the first one failed", () => {
    const { rerender } = render(
      <AgentScreenshotPair before="/old.png" after={null} label="Checkout, Build 12" />,
    )
    fireEvent.error(screen.getByRole("img", { name: /^Before screenshot/ }))

    rerender(<AgentScreenshotPair before="/new.png" after={null} label="Checkout, Build 12" />)

    expect(screen.getByRole("img", { name: /^Before screenshot/ })).toHaveAttribute(
      "src",
      "/new.png",
    )
    expect(screen.queryByText("This screenshot is no longer available.")).not.toBeInTheDocument()
  })
})
