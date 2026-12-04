import { act, fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { describe, expect, it, vi } from "vitest"

import { replicaBrowseData } from "@/storybook/fixtures/replica-browse"
import type * as AnnotationShortcut from "@utils/is-annotation-shortcut"
import { OPTIONS_TOGGLE_EVENT } from "@utils/preview-bridge/constants"

import { PrototypePreview } from "."

vi.mock("@utils/is-annotation-shortcut", async (importOriginal) => {
  const actual = await importOriginal<typeof AnnotationShortcut>()
  const { asTrustedKeyboardEvent } = await import("@/test/as-trusted-keyboard-event")
  return {
    ...actual,
    isAnnotationShortcut(event: KeyboardEvent, shortcut?: "s" | "c" | "o", shift = false) {
      return actual.isAnnotationShortcut(asTrustedKeyboardEvent(event), shortcut, shift)
    },
  }
})

const props = {
  address: "http://replica.localhost:19500/repositories/2001/replica?return_path=%2F",
  externalAddress: replicaBrowseData.selectedBuild!.previewUrl,
  copy: { ...replicaBrowseData, openInNewTabLabel: "Open in new tab" },
  iframeRef: createRef<HTMLIFrameElement>(),
  previewUrl: replicaBrowseData.selectedBuild!.previewUrl,
  frameTitle: replicaBrowseData.selectedBuild!.frameTitle,
  previewTheme: "light" as const,
}

describe("PrototypePreview()", () => {
  it("preserves the external-tab control for consumers that do not supply minimize", () => {
    render(<PrototypePreview {...props} />)
    const link = screen.getByRole("link", { name: props.copy.openInNewTabLabel })
    expect(link).toHaveAttribute("href", props.externalAddress)
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
    expect(screen.getByRole("textbox", { name: props.copy.previewUrlLabel })).toHaveValue(
      props.address,
    )
    expect(
      screen.queryByRole("button", { name: replicaBrowseData.minimizeHubLabel }),
    ).not.toBeInTheDocument()
  })

  it("opens the open address in a new tab beside minimize", () => {
    const minimize = { label: replicaBrowseData.minimizeHubLabel, onClick: vi.fn() }
    const openAddress = "http://b12.preview.replica.localhost:19500/settings"
    render(<PrototypePreview {...props} openAddress={openAddress} minimize={minimize} />)
    expect(screen.getByRole("link", { name: props.copy.openInNewTabLabel })).toHaveAttribute(
      "href",
      openAddress,
    )
    expect(screen.getByRole("button", { name: minimize.label })).toBeInTheDocument()
  })

  it("uses minimize without external-tab copy and keeps the same frame through viewport changes", () => {
    const onClick = vi.fn()
    const minimize = { label: replicaBrowseData.minimizeHubLabel, onClick }
    const { rerender } = render(
      <PrototypePreview {...props} copy={replicaBrowseData} minimize={minimize} />,
    )
    const frame = screen.getByTitle(props.frameTitle)
    expect(frame).toHaveAttribute(
      "sandbox",
      "allow-downloads allow-forms allow-modals allow-popups allow-same-origin allow-scripts",
    )
    expect(
      screen.queryByRole("link", { name: props.copy.openInNewTabLabel }),
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: minimize.label }))
    expect(onClick).toHaveBeenCalledOnce()

    rerender(<PrototypePreview {...props} copy={replicaBrowseData} minimize={minimize} minimized />)
    expect(frame.closest(".review-shell__preview")).toHaveClass("review-shell__preview--minimized")
    expect(screen.getByTitle(props.frameTitle)).toBe(frame)
    expect(frame).toHaveAttribute("src", props.previewUrl)
    rerender(
      <PrototypePreview
        {...props}
        copy={replicaBrowseData}
        minimize={minimize}
        minimized={false}
      />,
    )
    expect(screen.getByTitle(props.frameTitle)).toBe(frame)
    expect(frame.closest(".review-shell__preview")).not.toHaveClass(
      "review-shell__preview--minimized",
    )
  })

  it("keeps controls folds and the same frame through dismissal and minimization", async () => {
    const controlled = { ...props, controlsIdentity: "preview-controls-test" }
    const { rerender } = render(<PrototypePreview {...controlled} />)
    const frame = screen.getByTitle(props.frameTitle)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Options" }))
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole("button", { name: "Collapse options" }))
    rerender(<PrototypePreview {...controlled} minimized />)
    expect(screen.getByTitle(props.frameTitle)).toBe(frame)
    expect(screen.getByRole("button", { name: "Expand options" })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    expect(screen.queryByRole("button", { name: "Expand options" })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Options" }))
    expect(screen.getByRole("button", { name: "Expand options" })).toBeInTheDocument()
    expect(screen.getByTitle(props.frameTitle)).toBe(frame)
    expect(frame).toHaveAttribute("src", props.previewUrl)
  })

  it("allows a fresh handshake at the same URL after recovering from a timeout", async () => {
    vi.useFakeTimers()
    try {
      const fallback = <div role="status">Screenshot fallback</div>
      function preview(ready: boolean) {
        return <PrototypePreview {...props} ready={ready} fallback={fallback} />
      }
      const { rerender } = render(preview(false))

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000)
      })
      expect(screen.getByRole("status")).toHaveTextContent("Screenshot fallback")

      rerender(preview(true))
      expect(screen.queryByRole("status")).not.toBeInTheDocument()

      rerender(preview(false))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(7999)
      })
      expect(screen.queryByRole("status")).not.toBeInTheDocument()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
      expect(screen.getByRole("status")).toHaveTextContent("Screenshot fallback")
    } finally {
      vi.useRealTimers()
    }
  })

  it("toggles options with O from Hub and from the focused preview, except while typing or in menus, and returns focus to the toggle on close", () => {
    render(<PrototypePreview {...props} controlsIdentity="preview-options-shortcut" />)
    const options = screen.getByRole("button", { name: "Options" })
    expect(options).toHaveAttribute("aria-keyshortcuts", "O")
    expect(options).toHaveAttribute("aria-expanded", "false")

    fireEvent.keyDown(screen.getByRole("textbox", { name: props.copy.previewUrlLabel }), {
      key: "o",
    })
    expect(options).toHaveAttribute("aria-expanded", "false")
    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    document.body.append(menu)
    fireEvent.keyDown(window, { key: "o" })
    act(() => {
      window.dispatchEvent(new Event(OPTIONS_TOGGLE_EVENT))
    })
    expect(options).toHaveAttribute("aria-expanded", "false")
    menu.remove()

    fireEvent.keyDown(window, { key: "o" })
    expect(options).toHaveAttribute("aria-expanded", "true")
    expect(options).not.toHaveFocus()
    act(() => {
      window.dispatchEvent(new Event(OPTIONS_TOGGLE_EVENT))
    })
    expect(options).toHaveAttribute("aria-expanded", "false")
    expect(options).toHaveFocus()
  })
})
