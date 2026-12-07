import { fireEvent, render, screen } from "@testing-library/react"
import { useRef, useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { HubThemeProvider } from "@components/hub-theme-provider"
import type { CopilotAppContinuationCopy } from "@components/copilot-app-continuation/types"

import { CopilotAppContinuationDialog } from "."

describe("CopilotAppContinuationDialog()", () => {
  it.each(["close button", "Escape", "unmount", "caller-directed close"])(
    "preserves the intended focus destination after %s",
    (dismissal) => {
      const copy: CopilotAppContinuationCopy = {
        continuationHeading: "Continue in Copilot app",
        continueMessage: "Continue working on your plan.",
        installMessage: "Install the app first.",
        downloadLabel: "Download the app",
        downloadUrl: "https://github.com/github/app#install",
        openAppLabel: "Open Copilot app",
        closeLabel: "Close Copilot app dialog",
        copyPromptLabel: "Copy prompt",
        copiedLabel: "Copied prompt",
        copyErrorLabel: "Could not copy the prompt.",
      }
      const submission = {
        prompt: "Build a prototype",
        url: "https://github.com/copilot/app/launch",
      }
      const onClose = vi.fn()
      function Example({ visible = true }: { visible?: boolean }) {
        const [open, setOpen] = useState(false)
        const brief = useRef<HTMLInputElement>(null)
        return (
          <>
            <button onClick={() => setOpen(true)}>Continue prototype</button>
            <input ref={brief} aria-label="Prototype brief" />
            {visible && open ? (
              <CopilotAppContinuationDialog
                submission={submission}
                copy={copy}
                onClose={() => {
                  onClose()
                  setOpen(false)
                  if (dismissal === "caller-directed close") brief.current?.focus()
                }}
              />
            ) : null}
          </>
        )
      }
      const view = render(<Example />, { wrapper: HubThemeProvider })
      const trigger = screen.getByRole("button", { name: "Continue prototype" })
      trigger.focus()
      fireEvent.click(trigger)
      const dialog = screen.getByRole("dialog", { name: copy.continuationHeading })
      expect(dialog).toHaveFocus()

      if (dismissal === "unmount") view.rerender(<Example visible={false} />)
      else if (dismissal === "Escape") fireEvent.keyDown(dialog, { key: "Escape" })
      else fireEvent.click(screen.getByRole("button", { name: copy.closeLabel }))

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(
        dismissal === "caller-directed close"
          ? screen.getByRole("textbox", { name: "Prototype brief" })
          : trigger,
      ).toHaveFocus()
      expect(onClose).toHaveBeenCalledTimes(dismissal === "unmount" ? 0 : 1)
    },
  )
})
