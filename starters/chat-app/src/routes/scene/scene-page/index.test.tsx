import "@testing-library/jest-dom/vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { SlackScene } from "@data/scenes/model"
import type { SurfaceFor } from "@platforms/types"

import { ScenePage } from "./index"

vi.mock("@platforms/slack", () => ({
  default: ({ overlayId, toast, onAction, onCloseOverlay }: SurfaceFor<"slack">) => (
    <div>
      <p>overlay: {overlayId ?? "none"}</p>
      <p>toast: {toast ?? "none"}</p>
      {["open", "toast", "close", "go", "unknown"].map((id) => (
        <button key={id} onClick={() => onAction(id)}>
          {id}
        </button>
      ))}
      <button onClick={onCloseOverlay}>dismiss</button>
    </div>
  ),
}))

const scene: SlackScene = {
  platform: "slack",
  id: "test",
  title: "Test",
  chrome: { workspace: "Acme", conversation: { name: "general", kind: "channel" }, sidebar: [] },
  messages: [],
  overlays: { form: { type: "modal", blocks: [] } },
  actions: {
    open: { open: "form" },
    toast: { toast: "Saved" },
    close: { close: true },
    go: { goTo: "other" },
  },
}

describe("ScenePage", () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("opens an overlay, closes it, and closes it again when a toast replaces it", async () => {
    render(<ScenePage scene={scene} onGoTo={() => {}} />)
    expect(await screen.findByText("overlay: none")).toBeInTheDocument()

    fireEvent.click(screen.getByText("open"))
    expect(screen.getByText("overlay: form")).toBeInTheDocument()

    fireEvent.click(screen.getByText("close"))
    expect(screen.getByText("overlay: none")).toBeInTheDocument()

    fireEvent.click(screen.getByText("open"))
    fireEvent.click(screen.getByText("toast"))
    expect(screen.getByText("overlay: none")).toBeInTheDocument()
    expect(screen.getByText("toast: Saved")).toBeInTheDocument()
  })

  it("starts with the scene's initial overlay and lets the surface dismiss it", async () => {
    render(<ScenePage scene={{ ...scene, initialOverlay: "form" }} onGoTo={() => {}} />)
    expect(await screen.findByText("overlay: form")).toBeInTheDocument()

    fireEvent.click(screen.getByText("dismiss"))
    expect(screen.getByText("overlay: none")).toBeInTheDocument()
  })

  it("hides the toast after a few seconds", async () => {
    render(<ScenePage scene={scene} onGoTo={() => {}} />)
    await screen.findByText("toast: none")
    vi.useFakeTimers()

    fireEvent.click(screen.getByText("toast"))
    expect(screen.getByText("toast: Saved")).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(3000)
    })
    expect(screen.getByText("toast: none")).toBeInTheDocument()
  })

  it("goes to another scene and ignores actions the scene does not define", async () => {
    const onGoTo = vi.fn()
    render(<ScenePage scene={scene} onGoTo={onGoTo} />)
    await screen.findByText("overlay: none")

    fireEvent.click(screen.getByText("unknown"))
    expect(onGoTo).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText("go"))
    expect(onGoTo).toHaveBeenCalledWith("other")
  })
})
