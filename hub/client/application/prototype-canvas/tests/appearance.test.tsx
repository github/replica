import { act, fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { sharingFixture } from "./sharing-fixture"
import { App } from ".."

describe("App()", () => {
  it("resends the canvas accent to its own bridge on theme changes, readiness, and frame reload", async () => {
    sharingFixture()
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })
    expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled()
    const frame = screen.getByTitle<HTMLIFrameElement>("Demo prototype")
    const theme = view.container.querySelector<HTMLElement>(".canvas-base")!
    const post = vi.spyOn(frame.contentWindow!, "postMessage")
    theme.style.setProperty("--fgColor-accent", "#58a6ff")
    fireEvent.click(screen.getByRole("button", { name: "Dark appearance" }))
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:canvas:theme", accent: "#58a6ff" }),
      "http://localhost:4321",
    )
    theme.style.setProperty("--fgColor-accent", "#0969da")
    fireEvent.click(screen.getByRole("button", { name: "Light appearance" }))
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "replica:canvas:theme", accent: "#0969da" }),
      "http://localhost:4321",
    )
    post.mockClear()
    const ready = { type: "replica:canvas:ready", nonce: "theme", protocolVersion: 1 }
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "http://localhost:9999",
        source: frame.contentWindow,
        data: ready,
      }),
    )
    expect(post).not.toHaveBeenCalled()
    fireEvent(
      window,
      new MessageEvent("message", { origin: "http://localhost:4321", source: window, data: ready }),
    )
    expect(post).not.toHaveBeenCalled()
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "http://localhost:4321",
        source: frame.contentWindow,
        data: ready,
      }),
    )
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:canvas:theme", accent: "#0969da" }),
      "http://localhost:4321",
    )
    post.mockClear()
    fireEvent.click(screen.getByRole("button", { name: "Reload preview" }))
    const replacement = screen.getByTitle<HTMLIFrameElement>("Demo prototype")
    expect(replacement).not.toBe(frame)
    const replacementPost = vi.spyOn(replacement.contentWindow!, "postMessage")
    fireEvent.load(replacement)
    expect(replacementPost).toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:canvas:theme", accent: "#0969da" }),
      "http://localhost:4321",
    )
    expect(post).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "replica:canvas:theme" }),
      expect.anything(),
    )
    view.unmount()
  })
  it.each(["light", "dark"] as const)(
    "starts the canvas and preview in the system's %s appearance independently of the host theme",
    async (appearance) => {
      vi.stubGlobal(
        "matchMedia",
        vi.fn((query: string) => ({
          matches: query === "(prefers-color-scheme: dark)" && appearance === "dark",
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        })),
      )
      sharingFixture()
      const hostAppearance = appearance === "light" ? "dark" : "light"
      const view = render(
        <div data-color-mode={hostAppearance}>
          <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />
        </div>,
      )
      await screen.findByRole("button", { name: "Publish" })
      expect(
        view.container.querySelector(".canvas-base")?.closest("[data-color-mode]"),
      ).toHaveAttribute("data-color-mode", appearance)
      expect(screen.getByTitle("Demo prototype")).toHaveStyle({ colorScheme: appearance })
      view.unmount()
    },
  )
  it("themes canvas controls and dialogs with the preview without reloading it", async () => {
    sharingFixture()
    const view = render(
      <App config={{ name: "Demo", prototypeUrl: "http://localhost:4321/", token: "local" }} />,
    )
    await screen.findByRole("button", { name: "Publish" })
    const frame = screen.getByTitle("Demo prototype")
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    const controls = screen.getByRole("complementary", { name: "Options" })
    const theme = view.container.querySelector(".canvas-base")?.closest("[data-color-mode]")
    const browserTheme = screen
      .getByRole("navigation", { name: "Prototype navigation" })
      .closest("[data-color-mode]")
    const browserMode = browserTheme?.getAttribute("data-color-mode")
    for (const appearance of ["dark", "light"] as const) {
      fireEvent.click(
        screen.getByRole("button", {
          name: appearance === "dark" ? "Dark appearance" : "Light appearance",
        }),
      )
      fireEvent.click(screen.getByRole("button", { name: "Share prototype" }))
      const dialog = screen.getByRole("alertdialog", { name: "Publish before sharing" })
      expect(theme).toHaveAttribute("data-color-mode", appearance)
      expect(dialog.closest("[data-color-mode]")).toBe(theme)
      expect(controls.closest("[data-color-mode]")).toBe(theme)
      expect(browserTheme).not.toBe(theme)
      expect(browserTheme).toHaveAttribute("data-color-mode", browserMode)
      expect(frame).toHaveStyle({ colorScheme: appearance })
      expect(screen.getByTitle("Demo prototype")).toBe(frame)
      expect(frame).toHaveAttribute("src", "http://localhost:4321/")
      fireEvent.click(screen.getByRole("button", { name: "Close sharing readiness" }))
    }
    view.unmount()
  })
})
