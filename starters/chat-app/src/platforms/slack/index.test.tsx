import "@testing-library/jest-dom/vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { SlackScene } from "@data/scenes/model"

import SlackSurface from "./index"

const scene: SlackScene = {
  platform: "slack",
  id: "test",
  title: "Test scene",
  chrome: {
    workspace: "Acme",
    conversation: { name: "general", kind: "channel", topic: "Company news" },
    sidebar: [{ title: "Channels", items: [{ label: "general", active: true }] }],
  },
  messages: [
    {
      id: "app",
      author: { name: "Acme Tasks", kind: "app" },
      time: "9:41 AM",
      blocks: [
        {
          type: "actions",
          elements: [
            { type: "button", action_id: "open_it", text: { type: "plain_text", text: "Open" } },
          ],
        },
      ],
    },
    {
      id: "private",
      author: { name: "Acme Tasks", kind: "app" },
      time: "9:42 AM",
      ephemeral: true,
      text: "Only for you",
    },
  ],
  overlays: {
    form: {
      type: "modal",
      title: { type: "plain_text", text: "Create task" },
      submit: { type: "plain_text", text: "Create" },
      close: { type: "plain_text", text: "Cancel" },
      blocks: [
        {
          type: "input",
          block_id: "title",
          label: { type: "plain_text", text: "Title" },
          element: { type: "plain_text_input", action_id: "title" },
        },
      ],
    },
  },
}

function renderSurface(props: Partial<Parameters<typeof SlackSurface>[0]> = {}) {
  const onAction = vi.fn()
  const onCloseOverlay = vi.fn()
  render(
    <SlackSurface onAction={onAction} onCloseOverlay={onCloseOverlay} scene={scene} {...props} />,
  )
  return { onAction, onCloseOverlay }
}

describe("SlackSurface", () => {
  afterEach(cleanup)

  it("shows the scene title as the page heading and the conversation around it", () => {
    renderSurface()

    expect(screen.getByRole("heading", { level: 1, name: "Test scene" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "general" })).toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "Acme channels" })).toBeInTheDocument()
    expect(screen.getAllByText("APP")).toHaveLength(2)
  })

  it("labels an ephemeral message as visible only to you", () => {
    renderSurface()

    const message = screen.getByText("Only for you").closest("li")
    expect(message).toHaveTextContent("Only visible to you")
    expect(screen.getAllByText("Only visible to you")).toHaveLength(1)
  })

  it("reports the action id of a button in a message", async () => {
    const { onAction } = renderSurface()

    fireEvent.click(screen.getByRole("button", { name: "Open" }))

    await waitFor(() => expect(onAction).toHaveBeenCalledWith("open_it"))
  })

  it("announces a toast politely", () => {
    renderSurface({ toast: "Task created" })

    expect(screen.getByRole("status")).toHaveTextContent("Task created")
  })

  describe("modal", () => {
    it("opens as a labelled dialog and moves focus into it", () => {
      renderSurface({ overlayId: "form" })

      const dialog = screen.getByRole("dialog", { name: "Create task" })
      expect(dialog).toHaveAttribute("aria-modal", "true")
      expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveFocus()
    })

    it("does not render a dialog when the overlay id is unknown or missing", () => {
      renderSurface({ overlayId: "missing" })

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    })

    it("submits through the action id submit", () => {
      const { onAction, onCloseOverlay } = renderSurface({ overlayId: "form" })

      fireEvent.click(screen.getByRole("button", { name: "Create" }))

      expect(onAction).toHaveBeenCalledWith("submit")
      expect(onCloseOverlay).not.toHaveBeenCalled()
    })

    it.each([
      ["the cancel button", () => fireEvent.click(screen.getByRole("button", { name: "Cancel" }))],
      ["the close button", () => fireEvent.click(screen.getByRole("button", { name: "Close" }))],
      ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
      ["a click on the backdrop", () => fireEvent.click(screen.getByRole("dialog").parentElement!)],
    ])("closes with %s", (_name, close) => {
      const { onCloseOverlay } = renderSurface({ overlayId: "form" })

      close()

      expect(onCloseOverlay).toHaveBeenCalledTimes(1)
    })

    it("closes an open date picker with Escape before it closes the modal", async () => {
      const picker: SlackScene = {
        ...scene,
        overlays: {
          form: {
            type: "modal",
            title: { type: "plain_text", text: "Schedule" },
            close: { type: "plain_text", text: "Cancel" },
            blocks: [
              {
                type: "input",
                block_id: "start",
                label: { type: "plain_text", text: "Start" },
                element: { type: "datepicker", action_id: "start", initial_date: "2030-01-15" },
              },
            ],
          },
        },
      }
      const { onCloseOverlay } = renderSurface({ overlayId: "form", scene: picker })
      const field = screen.getByRole("textbox", { name: "Date" })

      fireEvent.click(field)
      expect(await screen.findByRole("dialog", { name: "Choose a date" })).toBeInTheDocument()

      fireEvent.keyDown(field, { key: "Escape" })
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "Choose a date" })).not.toBeInTheDocument(),
      )
      expect(onCloseOverlay).not.toHaveBeenCalled()

      fireEvent.keyDown(field, { key: "Escape" })
      expect(onCloseOverlay).toHaveBeenCalledTimes(1)
    })

    it("closes an open select menu with Escape before it closes the modal", async () => {
      const withSelect: SlackScene = {
        ...scene,
        overlays: {
          form: {
            type: "modal",
            title: { type: "plain_text", text: "Pick" },
            close: { type: "plain_text", text: "Cancel" },
            blocks: [
              {
                type: "input",
                block_id: "team",
                label: { type: "plain_text", text: "Team" },
                element: {
                  type: "static_select",
                  action_id: "team",
                  placeholder: { type: "plain_text", text: "Choose a team" },
                  options: [{ text: { type: "plain_text", text: "Design" }, value: "design" }],
                },
              },
            ],
          },
        },
      }
      const { onCloseOverlay } = renderSurface({ overlayId: "form", scene: withSelect })
      const select = screen.getByRole("combobox")

      fireEvent.click(select)
      expect(await screen.findByRole("option", { name: "Design" })).toBeInTheDocument()

      fireEvent.keyDown(select, { key: "Escape" })
      expect(onCloseOverlay).not.toHaveBeenCalled()
    })

    it("closes a confirm dialog with Escape before it closes the modal", async () => {
      const withConfirm: SlackScene = {
        ...scene,
        overlays: {
          form: {
            type: "modal",
            title: { type: "plain_text", text: "Danger" },
            close: { type: "plain_text", text: "Cancel" },
            blocks: [
              {
                type: "actions",
                elements: [
                  {
                    type: "button",
                    action_id: "remove",
                    text: { type: "plain_text", text: "Remove" },
                    confirm: {
                      title: { type: "plain_text", text: "Remove it?" },
                      text: { type: "plain_text", text: "This cannot be undone." },
                      confirm: { type: "plain_text", text: "Remove" },
                      deny: { type: "plain_text", text: "Keep" },
                    },
                  },
                ],
              },
            ],
          },
        },
      }
      const { onAction, onCloseOverlay } = renderSurface({
        overlayId: "form",
        scene: withConfirm,
      })

      fireEvent.click(screen.getByRole("button", { name: "Remove" }))
      const confirm = await screen.findByRole("alertdialog")

      fireEvent.keyDown(confirm, { key: "Escape" })
      expect(onCloseOverlay).not.toHaveBeenCalled()
      expect(onAction).not.toHaveBeenCalled()
    })

    it("stays open when the click lands inside the dialog", () => {
      const { onCloseOverlay } = renderSurface({ overlayId: "form" })

      fireEvent.click(screen.getByRole("dialog"))

      expect(onCloseOverlay).not.toHaveBeenCalled()
    })

    it("returns focus to the control that opened it", () => {
      const opener = document.createElement("button")
      document.body.append(opener)
      opener.focus()

      const { unmount } = render(
        <SlackSurface
          onAction={() => {}}
          onCloseOverlay={() => {}}
          overlayId="form"
          scene={scene}
        />,
      )
      unmount()

      expect(opener).toHaveFocus()
      opener.remove()
    })
  })
})
