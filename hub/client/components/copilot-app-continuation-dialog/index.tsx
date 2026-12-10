import { useRef } from "react"

import { CopilotAppContinuation } from "@components/copilot-app-continuation"
import { CanvasDialog } from "@components/prototype-canvas-dialog"
import type {
  CopilotAppContinuationCopy,
  CopilotAppSubmission,
} from "@components/copilot-app-continuation/types"

export function CopilotAppContinuationDialog({
  submission,
  copy,
  onClose,
  onOpenApp,
}: {
  submission: CopilotAppSubmission
  copy: CopilotAppContinuationCopy
  onClose: () => void
  onOpenApp?: (url: string) => void
}) {
  const dialog = useRef<HTMLDivElement>(null)

  return (
    <CanvasDialog
      title={copy.continuationHeading}
      closeLabel={copy.closeLabel}
      onClose={onClose}
      className="copilot-app-continuation-dialog"
      initialFocusRef={dialog}
    >
      <div ref={dialog} tabIndex={-1}>
        <CopilotAppContinuation submission={submission} copy={copy} onOpenApp={onOpenApp} />
      </div>
    </CanvasDialog>
  )
}
