import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { expect, it, vi } from "vitest"

import { BrowserBar } from "."

const address = "http://localhost:5173/#/cli/cli/tree/main"

function renderBar(onNavigate = vi.fn(), appearance: "light" | "dark" = "light") {
  render(
    <BrowserBar
      address={address}
      canGoBack
      canGoForward={false}
      appearance={appearance}
      onAppearanceChange={vi.fn()}
      onBack={vi.fn()}
      onForward={vi.fn()}
      onNavigate={onNavigate}
      onOpenTab={async () => {}}
      onReload={vi.fn()}
    />,
  )
  return onNavigate
}

it.each(["light", "dark"] as const)(
  "uses the system's %s fallback independently of the selected prototype appearance",
  (mode) => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(prefers-color-scheme: dark)" && mode === "dark",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    )
    renderBar(vi.fn(), mode === "light" ? "dark" : "light")
    const theme = screen
      .getByRole("navigation", { name: "Prototype navigation" })
      .closest("[data-color-mode]")
    expect(theme).toHaveAttribute("data-color-mode", "auto")
    expect(theme).toHaveAttribute("data-light-theme", "light")
    expect(theme).toHaveAttribute("data-dark-theme", "dark")
  },
)

it("keeps the system appearance as the fallback while preserving the selected prototype appearance", () => {
  let systemDark = false
  const listeners = new Set<() => void>()
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && systemDark,
      media: query,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    })),
  )

  renderBar(vi.fn(), "dark")
  const theme = screen
    .getByRole("navigation", { name: "Prototype navigation" })
    .closest("[data-color-mode]")
  const darkAppearance = screen.getByRole("button", { name: "Dark appearance" })

  expect(theme).toHaveAttribute("data-color-mode", "auto")
  expect(darkAppearance).toHaveAttribute("aria-pressed", "true")

  act(() => {
    systemDark = true
    for (const listener of listeners) listener()
  })

  expect(theme).toHaveAttribute("data-color-mode", "auto")
  expect(darkAppearance).toHaveAttribute("aria-pressed", "true")

  act(() => {
    systemDark = false
    for (const listener of listeners) listener()
  })

  expect(theme).toHaveAttribute("data-color-mode", "auto")
  expect(darkAppearance).toHaveAttribute("aria-pressed", "true")
})

it("keeps navigation on the prototype origin and reports invalid addresses", () => {
  const navigate = renderBar()
  const input = screen.getByRole("textbox", { name: "Prototype address" })
  fireEvent.change(input, { target: { value: "/settings?tab=account#profile" } })
  fireEvent.submit(input.closest("form")!)
  expect(navigate).toHaveBeenCalledWith("http://localhost:5173/settings?tab=account#profile")

  fireEvent.change(input, { target: { value: "https://elsewhere.example/" } })
  fireEvent.submit(input.closest("form")!)
  expect(screen.getByRole("alert")).toHaveTextContent("prototype's origin")
  expect(navigate).toHaveBeenCalledTimes(1)

  fireEvent.change(input, { target: { value: "http://[invalid" } })
  fireEvent.submit(input.closest("form")!)
  expect(screen.getByRole("alert")).toHaveTextContent("valid URL")
})

it("exposes browser actions and resets an edited address with Escape", () => {
  renderBar()
  expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled()
  expect(screen.getByRole("button", { name: "Back" })).toBeEnabled()
  expect(screen.getByRole("button", { name: "Light appearance" })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  expect(screen.getByRole("button", { name: "Open preview in browser" })).toBeEnabled()
  const input = screen.getByRole("textbox", { name: "Prototype address" })
  fireEvent.change(input, { target: { value: "/unfinished" } })
  fireEvent.keyDown(input, { key: "Escape" })
  expect(input).toHaveValue(address)
})

it("opens the current preview through the extension and shows failures", async () => {
  const open = vi.fn().mockRejectedValue(new Error("Could not open the browser."))
  render(
    <BrowserBar
      address={address}
      canGoBack={false}
      canGoForward={false}
      appearance="dark"
      onAppearanceChange={vi.fn()}
      onBack={vi.fn()}
      onForward={vi.fn()}
      onNavigate={vi.fn()}
      onOpenTab={open}
      onReload={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: "Open preview in browser" }))
  expect(open).toHaveBeenCalledOnce()
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Could not open the browser."),
  )
})
