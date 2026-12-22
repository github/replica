import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { defineScene } from "@data/scenes/model"

import "./test-setup"
import TeamsSurface from "./index"

const scene = defineScene({
  platform: "teams",
  id: "test",
  title: "Test scene",
  chrome: {
    workspace: "Acme",
    conversation: { name: "Project launch", kind: "channel" },
    sidebar: [{ title: "Acme Product", items: [{ label: "Project launch", active: true }] }],
  },
  messages: [
    {
      id: "person",
      author: { name: "Maya Chen" },
      time: "9:41 AM",
      text: "Hi <at>Acme Tasks</at>",
    },
    {
      id: "private",
      author: { name: "Acme Tasks", kind: "app" },
      time: "9:41 AM",
      ephemeral: true,
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [],
        actions: [{ type: "Action.Submit", id: "share", title: "Share" }],
      },
    },
  ],
  overlays: {
    form: {
      title: "Create task",
      card: {
        type: "AdaptiveCard",
        version: "1.5",
        body: [{ type: "TextBlock", text: "Name the task" }],
      },
    },
  },
  actions: {},
})

function renderSurface(props: Partial<Parameters<typeof TeamsSurface>[0]> = {}) {
  const onAction = vi.fn()
  const onCloseOverlay = vi.fn()
  render(
    <TeamsSurface scene={scene} onAction={onAction} onCloseOverlay={onCloseOverlay} {...props} />,
  )
  return { onAction, onCloseOverlay }
}

describe("TeamsSurface", () => {
  afterEach(cleanup)

  it("keeps the scene title as the page heading", () => {
    renderSurface()

    expect(screen.getByRole("heading", { level: 1, name: "Test scene" })).toBeInTheDocument()
  })

  it("marks private messages and app authors, and passes card actions on", () => {
    const { onAction } = renderSurface()
    const [person, privateReply] = within(
      screen.getByRole("list", { name: "Messages" }),
    ).getAllByRole("listitem")

    expect(within(privateReply).getByText("Only visible to you")).toBeInTheDocument()
    expect(within(privateReply).getByText("App")).toBeInTheDocument()
    expect(within(person).queryByText("Only visible to you")).not.toBeInTheDocument()
    expect(within(person).queryByText("App")).not.toBeInTheDocument()

    fireEvent.click(within(privateReply).getByRole("button", { name: "Share" }))
    expect(onAction).toHaveBeenCalledExactlyOnceWith("share")
  })

  it("shows the dialog named by overlayId and nothing when it is unknown", () => {
    const { onCloseOverlay } = renderSurface({ overlayId: "form" })

    expect(screen.getByRole("dialog", { name: "Create task" })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(onCloseOverlay).toHaveBeenCalledTimes(1)

    cleanup()
    renderSurface({ overlayId: "missing" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("announces the toast in a polite status region", () => {
    renderSurface({ toast: "Task created" })

    expect(screen.getByRole("status")).toHaveTextContent("Task created")
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
  })

  it("applies the scene color scheme", () => {
    const dark = { ...scene, chrome: { ...scene.chrome, colorScheme: "dark" as const } }
    const { container } = render(
      <TeamsSurface scene={dark} onAction={() => {}} onCloseOverlay={() => {}} />,
    )

    expect(container.firstElementChild).toHaveAttribute("data-scheme", "dark")
  })
})
