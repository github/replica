import { CopyIcon } from "@primer/octicons-react"
import { Button, Link, LinkButton, Text, VisuallyHidden } from "@primer/react"
import { useState } from "react"

import type { CopilotAppContinuationCopy, CopilotAppSubmission } from "./types"

import "./styles.css"

export function CopilotAppContinuation({
  submission,
  copy,
  onOpenApp,
}: {
  submission: CopilotAppSubmission
  copy: CopilotAppContinuationCopy
  onOpenApp?: (url: string) => void
}) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">("idle")

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(submission.prompt)
      setCopyState("copied")
    } catch {
      setCopyState("error")
    }
  }

  return (
    <div className="copilot-app-continuation">
      <Text as="p" size="small" className="copilot-app-continuation__message">
        {copy.continueMessage} {copy.installMessage}{" "}
        <Link inline href={copy.downloadUrl}>
          {copy.downloadLabel}
        </Link>
        .
      </Text>

      <div className="copilot-app-continuation__actions">
        <LinkButton
          href={submission.url}
          target="_blank"
          rel="noopener noreferrer"
          variant="primary"
          size="small"
          aria-label={copy.openAppLabel}
          onClick={(event) => {
            if (onOpenApp) {
              event.preventDefault()
              onOpenApp(submission.url)
            }
          }}
        >
          {copy.openAppLabel}
        </LinkButton>

        <Button
          type="button"
          variant="invisible"
          size="small"
          leadingVisual={CopyIcon}
          onClick={() => void copyPrompt()}
        >
          {copyState === "copied" ? copy.copiedLabel : copy.copyPromptLabel}
        </Button>
      </div>

      <VisuallyHidden role="status">
        {copyState === "copied" ? copy.copiedLabel : ""}
      </VisuallyHidden>

      {copyState === "error" ? (
        <p className="copilot-app-continuation__copy-error" role="alert">
          {copy.copyErrorLabel}
        </p>
      ) : null}
    </div>
  )
}
