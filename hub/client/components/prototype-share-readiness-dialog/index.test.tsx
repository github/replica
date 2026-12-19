import { fireEvent, render, screen, within } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import { resolvePublication } from "@utils/resolve-prototype-publication"
import { publicationExamples } from "@utils/resolve-prototype-publication/fixtures"
import {
  resolveShareReadiness,
  type ShareReadiness,
} from "@utils/resolve-prototype-share-readiness"
import { ShareReadinessDialog } from "."

function example(name: string) {
  const { state, hub } = publicationExamples[name]!
  return resolveShareReadiness(state, hub, resolvePublication(state, hub))
}

function renderDialog(readiness: ShareReadiness, busy = false) {
  const handlers = {
    onClose: vi.fn(),
    onConnect: vi.fn(),
    onPublish: vi.fn(),
    onRetry: vi.fn(),
    onManage: vi.fn(),
  }
  render(
    <ShareReadinessDialog
      readiness={readiness}
      busy={busy}
      shareButtonRef={createRef<HTMLButtonElement>()}
      {...handlers}
    />,
    { wrapper: HubThemeProvider },
  )
  return handlers
}

describe("ShareReadinessDialog()", () => {
  it.each([
    ["connect", "Connect to Hub", "onConnect"],
    ["ready", "Share prototype", "onManage"],
    ["retry", "Retry status", "onRetry"],
  ] as const)("offers one %s action after Cancel", (kind, label, handler) => {
    const handlers = renderDialog({ kind, title: "Sharing", detail: "Details" })
    const dialog = screen.getByRole("alertdialog", { name: "Sharing" })
    const action = within(dialog).getByRole("button", { name: label })
    const footer = action.closest<HTMLElement>('[data-component="Dialog.Footer"]')!
    expect(within(footer).getAllByRole("button")).toEqual([
      within(footer).getByRole("button", { name: "Cancel" }),
      action,
    ])
    expect(within(dialog).getAllByRole("button", { name: label })).toHaveLength(1)
    fireEvent.click(action)
    expect(handlers[handler]).toHaveBeenCalledOnce()
  })

  it("offers one publish action even when publication details include an action", () => {
    const readiness = example("Unpublished branch")
    expect(readiness.kind).toBe("publish")
    const handlers = renderDialog(readiness)
    const dialog = screen.getByRole("alertdialog", { name: readiness.title })
    const publish = within(dialog).getAllByRole("button", { name: "Publish" })
    expect(publish).toHaveLength(1)
    const footer = publish[0]!.closest<HTMLElement>('[data-component="Dialog.Footer"]')!
    expect(within(footer).getAllByRole("button")).toEqual([
      within(footer).getByRole("button", { name: "Cancel" }),
      publish[0],
    ])
    fireEvent.click(publish[0]!)
    expect(handlers.onPublish).toHaveBeenCalledOnce()
  })

  it.each(["checking", "restricted", "progress"] as const)(
    "offers only Close in the %s footer",
    (kind) => {
      const progress = example("Awaiting Hub import")
      const handlers = renderDialog({
        kind,
        title: "Sharing",
        detail: "Details",
        ...(kind === "progress" ? { publication: progress.publication } : {}),
      })
      const dialog = screen.getByRole("dialog", { name: "Sharing" })
      expect(screen.queryByRole("alertdialog", { name: "Sharing" })).not.toBeInTheDocument()
      const close = within(dialog).getByRole("button", { name: "Close" })
      const footer = close.closest<HTMLElement>('[data-component="Dialog.Footer"]')!
      expect(within(footer).getAllByRole("button")).toEqual([close])
      expect(
        within(dialog).queryByRole("button", { name: /Publish|Retry|Waiting for Copilot/ }),
      ).not.toBeInTheDocument()
      fireEvent.click(close)
      expect(handlers.onClose).toHaveBeenCalledOnce()
    },
  )

  it("locks the primary action while busy", () => {
    const handlers = renderDialog({ kind: "connect", title: "Sharing", detail: "Details" }, true)
    const action = within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Connect to Hub",
    })
    expect(action).toBeDisabled()
    fireEvent.click(action)
    expect(handlers.onConnect).not.toHaveBeenCalled()
  })
})
