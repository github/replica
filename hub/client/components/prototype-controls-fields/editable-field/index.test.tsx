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

  it.each([
    { min: 0, max: 10, value: 0 },
    { min: 0, max: 10, value: 10 },
    { min: 0.2, max: 1, value: 0.5 },
    { min: -10, max: 10, value: -5 },
    { min: 3, max: 3, value: 3 },
  ])(
    "shows the slider value without an editable number for $min to $max at $value",
    ({ min, max, value }) => {
      function Example({ current }: { current: number }) {
        return (
          <HubThemeProvider>
            <EditableField
              id="opacity"
              control={{
                id: "opacity",
                label: "Opacity",
                type: "slider",
                default: value,
                min,
                max,
                step: 0.1,
              }}
              value={current}
              disabled={false}
              onCommit={() => undefined}
            />
          </HubThemeProvider>
        )
      }
      const { rerender } = render(<Example current={value} />)
      const slider = screen.getByRole("slider", { name: "Opacity" })
      expect(slider).toHaveValue(String(value))
      expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument()
      expect(screen.getByText(String(value))).toBeVisible()
      rerender(<Example current={max} />)
      expect(slider).toHaveValue(String(max))
      expect(screen.getByText(String(max))).toBeVisible()
    },
  )
})
