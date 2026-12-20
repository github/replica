import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { CopyableTextInput } from "."

const props = {
  value: "https://replica.example/share/12345678-1234-1234-1234-123456789abc",
  label: "Usability review",
  copyLabel: "Copy link",
  copiedLabel: "Copied",
  copyErrorLabel: "Copy failed",
}

describe("CopyableTextInput()", () => {
  it("shows a labeled read-only URL and a copy button within the input control", () => {
    render(<CopyableTextInput {...props} />)

    expect(screen.getByRole("textbox", { name: "Usability review" })).toHaveValue(props.value)
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly")
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveAttribute("type", "button")
  })

  it("keeps the compact copy button beside the read-only URL", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    render(<CopyableTextInput {...props} compact />)

    const input = screen.getByRole("textbox", { name: "Usability review" })
    const button = screen.getByRole("button", { name: "Copy link" })
    expect(input).toHaveAttribute("readonly")
    expect(button).toHaveAccessibleDescription("Copy link")

    fireEvent.click(button)

    expect(writeText).toHaveBeenCalledExactlyOnceWith(props.value)
    expect(await screen.findByRole("button", { name: "Copied" })).toHaveAccessibleDescription(
      "Copied",
    )
  })

  it("copies the URL and names the successful action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    const { container } = render(<CopyableTextInput {...props} />)
    const announcement = container.querySelector('[aria-live="polite"]')
    expect(announcement).toHaveTextContent("")

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))

    expect(writeText).toHaveBeenCalledExactlyOnceWith(props.value)
    expect(await screen.findByRole("button", { name: "Copied" })).toBeEnabled()
    expect(announcement).toHaveTextContent("Copied")
    expect(announcement).toHaveAttribute("aria-atomic", "true")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("announces clipboard failure and resets a previously copied label", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Clipboard unavailable"))
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    render(<CopyableTextInput {...props} />)

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
    fireEvent.click(await screen.findByRole("button", { name: "Copied" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("Copy failed")
    expect(screen.getByRole("button", { name: "Copy link" })).toBeEnabled()
    expect(writeText).toHaveBeenCalledTimes(2)
  })

  it("does not mark a new URL as copied", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
    const { rerender } = render(<CopyableTextInput {...props} />)

    fireEvent.click(screen.getByRole("button", { name: "Copy link" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument())
    rerender(<CopyableTextInput {...props} value="https://replica.example/share/another" />)

    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument()
    expect(screen.getByRole("textbox")).toHaveValue("https://replica.example/share/another")
  })
})
