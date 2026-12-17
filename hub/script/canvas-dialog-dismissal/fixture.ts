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

const scenarios: Record<string, () => ReactNode> = {
  // Mirrors Prototype Details editing, where Escape returns to the details view.
  editing: () =>
    h(Opener, {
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
    }),
  protected: () =>
    h(Opener, {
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
    }),
  dismissible: () =>
    h(Opener, {
      title: "Dismissible",
      children: (close) =>
        h(
          CanvasDialog,
          { title: "Dismissible", closeLabel: "Close", onClose: closing("close", close) },
          h(Textarea, { "aria-label": "Draft" }),
        ),
    }),
  menu: () =>
    h(Opener, {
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
    }),
  creation: () => h(Creation),
}

const scenario = scenarios[location.hash.slice(1)]
if (!scenario) throw new Error(`Unknown dialog scenario: ${location.hash}`)
createRoot(document.getElementById("root")!).render(
  h(StrictMode, null, h(HubThemeProvider, null, scenario())),
)
