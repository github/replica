import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"

import { EditableField } from "."

describe("EditableField()", () => {
  it("keeps a pending draft, restores the applied value on rejection, and permits retry", async () => {
    let reject!: (error: Error) => void
    const onCommit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail
          }),
      )
      .mockResolvedValueOnce({ value: "Retried title" })
    render(
      <HubThemeProvider>
        <EditableField
          id="title"
          control={{ id: "title", label: "Title", type: "text", default: "Saved title" }}
          value="Saved title"
          disabled={false}
          onCommit={onCommit}
        />
      </HubThemeProvider>,
    )
    const input = screen.getByRole("textbox", { name: "Title" })
    fireEvent.change(input, { target: { value: "Unsaved title" } })
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith("Unsaved title"))
    expect(input).toHaveValue("Unsaved title")
    await act(async () => {
      reject(new Error("Preview rejected the update"))
      await Promise.resolve()
    })
    expect(input).toHaveValue("Saved title")
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(input).toHaveAccessibleDescription(/not applied/i)

    fireEvent.change(input, { target: { value: "Retried title" } })
    await waitFor(() => expect(onCommit).toHaveBeenLastCalledWith("Retried title"))
    await waitFor(() => expect(input).not.toHaveAttribute("aria-invalid", "true"))
    expect(input).toHaveValue("Retried title")
  })

  it("accepts exact numeric entry beside the slider and keeps both inputs labelled", async () => {
    const onCommit = vi.fn((next: unknown) => ({ value: next }))
    render(
      <HubThemeProvider>
        <EditableField
          id="opacity"
          control={{
            id: "opacity",
            label: "Opacity",
            type: "slider",
            default: 0.5,
            min: 0,
            max: 1,
            step: 0.1,
          }}
          value={0.5}
          disabled={false}
          onCommit={onCommit}
        />
      </HubThemeProvider>,
    )
    const slider = screen.getByRole("slider", { name: "Opacity" })
    const exact = screen.getByRole("spinbutton", { name: "Opacity" })
    expect(exact).toHaveAttribute("step", "0.1")

    fireEvent.change(exact, { target: { value: "0.7" } })
    await waitFor(() => expect(onCommit).toHaveBeenLastCalledWith(0.7))
    expect(slider).toHaveValue("0.7")

    fireEvent.change(exact, { target: { value: "2" } })
    expect(exact).toHaveAttribute("aria-invalid", "true")
    expect(exact).toHaveAccessibleDescription("must be <= max")
    expect(onCommit).toHaveBeenCalledTimes(1)
    fireEvent.blur(exact)
    expect(exact).toHaveValue(0.5)

    fireEvent.change(slider, { target: { value: "0.8" } })
    await waitFor(() => expect(onCommit).toHaveBeenLastCalledWith(0.8))
    expect(exact).toHaveValue(0.8)
  })
})
