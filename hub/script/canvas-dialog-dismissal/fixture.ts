import { ActionList, ActionMenu, Button, Textarea } from "@primer/react"
import { createElement as h, StrictMode, useLayoutEffect, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"

import { HubConfirmDialog } from "@components/hub-confirm-dialog"
import { HubThemeProvider } from "@components/hub-theme-provider"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import { CanvasPrototypeCreation } from "@features/canvas-prototype-creation"
import { creationCatalog } from "@/storybook/fixtures/creation-catalog"

declare global {
  interface Window {
    dialogEvents: string[]
    setCreationBusy: (busy: boolean) => void
  }
}

window.dialogEvents = []
function log(event: string) {
  window.dialogEvents.push(event)
}

function Opener({
  title,
  children,
}: {
  title: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return h(
    "div",
    null,
    h(Button, { onClick: () => setOpen(true) }, `Open ${title}`),
    open ? children(() => setOpen(false)) : null,
  )
}

function closing(event: string, close: () => void) {
  return () => {
    log(event)
    close()
  }
}

function Creation() {
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => {
    window.setCreationBusy = setBusy
  }, [])
  return h(CanvasPrototypeCreation, {
    catalog: { kind: "ready", data: creationCatalog },
    busy,
    sent: false,
    error: "",
    onSubmit: (input) => {
      log(`submit:${input.details.audience}`)
      return Promise.resolve()
    },
    onChange: () => undefined,
    onRetry: () => undefined,
    onConnect: () => undefined,
  })
}

function renderScenario(name: string): ReactNode {
  switch (name) {
    // Mirrors Prototype Details editing, where Escape returns to the details view.
    case "editing":
      return h(Opener, {
        title: "Edit details",
        children: (close) =>
          h(
            HubConfirmDialog,
            {
              title: "Edit details",
              confirmLabel: "Save",
              cancelLabel: "Cancel",
              confirmVariant: "primary",
              onCancel: closing("cancel", close),
              onEscape: closing("escape", close),
            },
            h(Textarea, { "aria-label": "Draft" }),
          ),
      })
    case "protected":
      return h(Opener, {
        title: "Protected",
        children: (close) =>
          h(
            CanvasDialog,
            {
              title: "Protected",
              closeLabel: "Close",
              closeOnBackdropClick: false,
              onClose: closing("close", close),
            },
            h(Textarea, { "aria-label": "Draft" }),
          ),
      })
    case "dismissible":
      return h(Opener, {
        title: "Dismissible",
        children: (close) =>
          h(
            CanvasDialog,
            { title: "Dismissible", closeLabel: "Close", onClose: closing("close", close) },
            h(Textarea, { "aria-label": "Draft" }),
          ),
      })
    case "menu":
      return h(Opener, {
        title: "With menu",
        children: (close) =>
          h(
            CanvasDialog,
            { title: "With menu", closeLabel: "Close", onClose: closing("close", close) },
            h(
              ActionMenu,
              null,
              h(ActionMenu.Button, null, "Choose"),
              h(
                ActionMenu.Overlay,
                null,
                h(ActionList, null, h(ActionList.Item, { onSelect: () => log("select") }, "First")),
              ),
            ),
          ),
      })
    case "creation":
      return h(Creation)
    default:
      throw new Error(`Unknown dialog scenario: ${name}`)
  }
}

createRoot(document.getElementById("root")!).render(
  h(StrictMode, null, h(HubThemeProvider, null, renderScenario(location.hash.slice(1)))),
)
