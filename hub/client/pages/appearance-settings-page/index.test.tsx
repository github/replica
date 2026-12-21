import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { AppearanceSettingsPage } from "."

const data = {
  heading: "Appearance",
  description: "Choose how Hub looks.",
  themeLabel: "Theme",
  options: [
    { value: "auto" as const, label: "System", description: "Match your device." },
    { value: "light" as const, label: "Light", description: "Always use light." },
    { value: "dark" as const, label: "Dark", description: "Always use dark." },
  ],
}

describe("AppearanceSettingsPage()", () => {
  it("marks the saved theme and reports a new choice", () => {
    const onColorModeChange = vi.fn()
    render(
      <AppearanceSettingsPage
        colorMode="light"
        data={data}
        onColorModeChange={onColorModeChange}
      />,
    )

    expect(screen.getByRole("group", { name: "Theme" })).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAccessibleDescription(
      "Always use dark.",
    )
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }))
    expect(onColorModeChange).toHaveBeenCalledExactlyOnceWith("dark")
  })
  it("selects a theme when its description is clicked", () => {
    const onColorModeChange = vi.fn()
    render(
      <AppearanceSettingsPage colorMode="dark" data={data} onColorModeChange={onColorModeChange} />,
    )

    fireEvent.click(screen.getByText("Always use light."))
    expect(onColorModeChange).toHaveBeenCalledExactlyOnceWith("light")
  })
})
