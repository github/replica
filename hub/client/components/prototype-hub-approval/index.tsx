import { CheckIcon, CopyIcon } from "@primer/octicons-react"
import { Button, ButtonGroup, IconButton, VisuallyHidden } from "@primer/react"
import { useEffect, useRef, useState } from "react"

import { copy } from "@utils/prototype-canvas/en"
import type { HubStatus } from "@utils/prototype-canvas/types"

import "./styles.css"

type Props = {
  pairing: NonNullable<HubStatus["pairing"]>
  onCancelPairing?: () => void
  cancelling?: boolean
}

export function HubApproval({ pairing, onCancelPairing, cancelling = false }: Props) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle")
  const groupRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    groupRef.current?.querySelector<HTMLAnchorElement>("a")?.focus()
  }, [])
  async function copyApprovalLink() {
    try {
      await navigator.clipboard.writeText(pairing.verificationUrl)
      setCopyStatus("copied")
    } catch {
      setCopyStatus("failed")
    }
  }
  return (
    <section className="hub-connection-approval" aria-label={copy.connectionApproval}>
      <p role="status">
        {copy.connectionWaiting} <strong>{pairing.userCode}</strong>.
      </p>
      <div className="hub-connection-approval-action-row">
        <ButtonGroup
          ref={groupRef}
          className="hub-connection-approval-actions"
          role="group"
          aria-label={copy.connectionApproval}
        >
          <Button
            as="a"
            variant="primary"
            size="medium"
            href={pairing.verificationUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            {copy.connectToHub}
          </Button>
          <IconButton
            icon={copyStatus === "copied" ? CheckIcon : CopyIcon}
            size="medium"
            className="hub-connection-approval-copy"
            aria-label={copyStatus === "copied" ? copy.approvalLinkCopied : copy.copyApprovalLink}
            type="button"
            onClick={() => void copyApprovalLink()}
          />
        </ButtonGroup>
        {onCancelPairing ? (
          <Button
            type="button"
            variant="default"
            size="medium"
            disabled={cancelling}
            aria-busy={cancelling}
            onClick={onCancelPairing}
          >
            {copy.cancelHubApproval}
          </Button>
        ) : null}
      </div>
      <VisuallyHidden role="status">
        {copyStatus === "copied" ? copy.approvalLinkCopied : ""}
      </VisuallyHidden>
      {copyStatus === "failed" ? <p role="alert">{copy.approvalCopyFailed}</p> : null}
    </section>
  )
}
