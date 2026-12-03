import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { SharePasswordField } from "."
import story from "./stories"

describe("SharePasswordField()", () => {
  it("prefills a generated password that can be hidden, copied and replaced", async () => {
    const generate = vi.fn().mockReturnValueOnce("first-generated-pass").mockReturnValue("second")
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<SharePasswordField {...story.args} generate={generate} />, {
      wrapper: HubThemeProvider,
    })
    const input = screen.getByLabelText(/^Password/)

    expect(input).toHaveValue("first-generated-pass")
    expect(input).toHaveAttribute("type", "text")
    expect(input).toBeRequired()
    expect(input).toHaveAttribute("minlength", "16")
    expect(input).toHaveAccessibleDescription(story.args.labels.hint)

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }))
    expect(input).toHaveAttribute("type", "password")
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("first-generated-pass"))
    expect(await screen.findByRole("button", { name: "Password copied" })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Generate a new password" }))
    expect(input).toHaveValue("second")
    expect(generate).toHaveBeenCalledTimes(2)
  })

  it("lets an optional password be cleared", () => {
    render(<SharePasswordField {...story.args} required={false} />, { wrapper: HubThemeProvider })
    const input = screen.getByLabelText(/^Password/)

    fireEvent.change(input, { target: { value: "" } })
    expect(input).toHaveValue("")
    expect(input).not.toBeRequired()
  })
})
