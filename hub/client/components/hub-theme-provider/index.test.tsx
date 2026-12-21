import { act } from "react"
import { createPortal } from "react-dom"
import { renderToString } from "react-dom/server"
import { fireEvent, render, screen } from "@testing-library/react"
import { Portal } from "@primer/react"
import { describe, expect, it, vi } from "vitest"

import { useHubTheme } from "@hooks/use-hub-theme"

import { HubThemeProvider } from "."

function ThemeProbe() {
  const { resolvedColorMode, setColorMode } = useHubTheme()

  return (
    <>
      <span>{resolvedColorMode}</span>
      <button onClick={() => setColorMode("dark")}>Use dark</button>
      <button onClick={() => setColorMode("auto")}>Use system</button>
      {createPortal(<button>Portaled control</button>, document.body)}
    </>
  )
}

describe("HubThemeProvider()", () => {
  it("follows the system until a reviewer selects a color mode", () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    const preference = Object.assign(window.matchMedia("(prefers-color-scheme: dark)"), {
      matches: true,
      addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        if (typeof listener === "function") {
          listeners.add(listener)
        }
      },
      removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
        if (typeof listener === "function") {
          listeners.delete(listener)
        }
      },
    })
    vi.spyOn(window, "matchMedia").mockReturnValue(preference)

    render(
      <HubThemeProvider>
        <ThemeProbe />
      </HubThemeProvider>,
    )
    expect(screen.getByText("dark")).toBeInTheDocument()
    expect(document.querySelector(".hub-theme")).toHaveAttribute("data-color-mode", "dark")
    const portal = screen.getByRole("button", { name: "Portaled control" })
    expect(portal.parentElement).toBe(document.body)
    expect(portal.closest("[data-color-mode]")).toBe(document.documentElement)
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")

    fireEvent.click(screen.getByRole("button", { name: "Use dark" }))
    portal.focus()
    act(() => {
      preference.matches = false
      for (const listener of listeners) listener({ matches: false } as MediaQueryListEvent)
    })
    expect(screen.getByText("dark")).toBeInTheDocument()
    expect(document.querySelector(".hub-theme")).toHaveAttribute("data-color-mode", "dark")
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
    expect(portal).toHaveFocus()

    fireEvent.click(screen.getByRole("button", { name: "Use system" }))
    expect(screen.getByText("light")).toBeInTheDocument()
    expect(document.querySelector(".hub-theme")).toHaveAttribute("data-color-mode", "light")
    expect(document.documentElement).toHaveAttribute("data-color-mode", "light")
    act(() => {
      preference.matches = true
      for (const listener of listeners) listener({ matches: true } as MediaQueryListEvent)
    })
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
    expect(portal).toHaveFocus()
  })

  it("keeps a reviewer's color mode after Hub reloads", () => {
    vi.spyOn(window, "matchMedia").mockReturnValue(
      Object.assign(window.matchMedia("(prefers-color-scheme: dark)"), { matches: false }),
    )
    const first = render(
      <HubThemeProvider>
        <ThemeProbe />
      </HubThemeProvider>,
    )
    fireEvent.click(screen.getByRole("button", { name: "Use dark" }))
    first.unmount()

    render(
      <HubThemeProvider>
        <ThemeProbe />
      </HubThemeProvider>,
    )
    expect(screen.getByText("dark")).toBeInTheDocument()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
  })

  it("restores a saved color mode after hydrating a prerendered page", () => {
    vi.spyOn(window, "matchMedia").mockReturnValue(
      Object.assign(window.matchMedia("(prefers-color-scheme: dark)"), { matches: false }),
    )
    const container = document.createElement("div")
    container.innerHTML = renderToString(<HubThemeProvider />)
    document.body.append(container)
    localStorage.setItem("replica:color-mode:v1", "dark")
    const onRecoverableError = vi.fn()

    render(<HubThemeProvider />, { container, hydrate: true, onRecoverableError })

    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
  })

  it("lets an explicit color mode override a saved choice", () => {
    localStorage.setItem("replica:color-mode:v1", "dark")
    render(
      <HubThemeProvider colorMode="light">
        <ThemeProbe />
      </HubThemeProvider>,
    )
    expect(screen.getByText("light")).toBeInTheDocument()
  })

  it("updates when the Storybook toolbar selects a color mode", () => {
    const { rerender } = render(
      <HubThemeProvider colorMode="light">
        <ThemeProbe />
      </HubThemeProvider>,
    )
    expect(screen.getByText("light")).toBeInTheDocument()
    expect(document.documentElement).toHaveAttribute("data-color-mode", "light")

    rerender(
      <HubThemeProvider colorMode="dark">
        <ThemeProbe />
      </HubThemeProvider>,
    )
    expect(screen.getByText("dark")).toBeInTheDocument()
    expect(document.querySelector(".hub-theme")).toHaveAttribute("data-color-mode", "dark")
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")
  })

  it.each([null, "light"])("restores the previous document theme %s on unmount", (previousMode) => {
    if (previousMode !== null)
      document.documentElement.setAttribute("data-color-mode", previousMode)
    const { unmount } = render(<HubThemeProvider colorMode="dark" />)
    expect(document.documentElement).toHaveAttribute("data-color-mode", "dark")

    unmount()
    expect(document.documentElement.getAttribute("data-color-mode")).toBe(previousMode)
    document.documentElement.removeAttribute("data-color-mode")
  })

  it.each(["dark", "light"] as const)(
    "keeps a prerendered page in the %s system theme through hydration",
    (systemMode) => {
      vi.spyOn(window, "matchMedia").mockReturnValue(
        Object.assign(window.matchMedia("(prefers-color-scheme: dark)"), {
          matches: systemMode === "dark",
        }),
      )
      const container = document.createElement("div")
      container.innerHTML = renderToString(<HubThemeProvider />)
      document.body.append(container)
      const root = document.documentElement
      const shell = container.querySelector(".hub-theme")
      const observer = new MutationObserver(() => {})
      observer.observe(root, {
        attributeFilter: ["data-color-mode"],
        attributeOldValue: true,
        subtree: true,
      })
      const consoleError = vi.spyOn(console, "error")
      const onRecoverableError = vi.fn()

      render(<HubThemeProvider />, { container, hydrate: true, onRecoverableError })
      const records = observer.takeRecords()
      observer.disconnect()

      let state = {
        html: root.getAttribute("data-color-mode"),
        shell: shell?.getAttribute("data-color-mode") ?? null,
      }
      const states = [state]
      for (const record of records.toReversed()) {
        if (record.target === root) state = { ...state, html: record.oldValue }
        else if (record.target === shell) state = { ...state, shell: record.oldValue }
        else continue
        states.unshift(state)
      }
      // styles.css paints the shell dark for a dark system until <html> has a mode.
      const painted = states.map(({ html, shell }) => ({
        html: html ?? systemMode,
        shell: html === null && systemMode === "dark" ? "dark" : shell,
      }))
      expect(painted).toEqual(states.map(() => ({ html: systemMode, shell: systemMode })))
      expect(states.at(-1)).toEqual({ html: systemMode, shell: systemMode })
      expect(onRecoverableError).not.toHaveBeenCalled()
      expect(consoleError).not.toHaveBeenCalled()
    },
  )

  it("renders Primer overlays inside the themed portal root above the page", () => {
    render(
      <HubThemeProvider colorMode="light">
        <Portal>
          <span>Overlay content</span>
        </Portal>
      </HubThemeProvider>,
    )

    const overlay = screen.getByText("Overlay content")
    const portalRoot = document.querySelector(".hub-theme")?.firstElementChild
    expect(portalRoot).toContainElement(overlay)
    expect(getComputedStyle(portalRoot!).zIndex).toBe("var(--zIndex-overlay)")
  })
})
