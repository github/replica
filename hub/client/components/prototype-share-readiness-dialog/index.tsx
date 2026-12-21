import { useId, type RefObject } from "react"

import type { ShareReadiness } from "@utils/resolve-prototype-share-readiness"
import { readinessCopy as copy } from "@utils/resolve-prototype-share-readiness/en"
import { publicationCopy } from "@utils/resolve-prototype-publication/en"

import { BranchPublication } from "../prototype-branch-publication"
import { CanvasDialog } from "../prototype-canvas-dialog"
import { HubConfirmDialog } from "../hub-confirm-dialog"

export function ShareReadinessDialog({
  readiness,
  busy,
  shareButtonRef,
  onClose,
  onConnect,
  onPublish,
  onRetry,
  onManage,
}: {
  readiness: ShareReadiness
  busy: boolean
  shareButtonRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
  onConnect: () => void
  onPublish: () => void
  onRetry: () => void
  onManage: () => void
}) {
  const descriptionId = useId()
  const publication = readiness.publication
  const publicationAction =
    publication &&
    publication.kind !== "disconnected" &&
    publication.kind !== "requested" &&
    publication.action !== "none"
      ? {
          label: publication.label,
          onClick: publication.action === "retry" ? onRetry : onPublish,
        }
      : undefined
  const action =
    readiness.kind === "connect"
      ? { label: copy.connectAction, onClick: onConnect }
      : readiness.kind === "ready"
        ? { label: copy.manage, onClick: onManage }
        : readiness.kind === "retry"
          ? { label: publicationCopy.retry, onClick: onRetry }
          : publicationAction
  const content = (
    <>
      <p id={descriptionId} role="status">
        {readiness.detail}
      </p>
      {["connect", "publish", "ready"].includes(readiness.kind) ? <p>{copy.boundary}</p> : null}
      {readiness.publication ? (
        <BranchPublication
          publication={readiness.publication}
          dirty={false}
          busy={busy}
          onPublish={onPublish}
          onRetry={onRetry}
          showAction={false}
        />
      ) : null}
    </>
  )

  if (action)
    return (
      <HubConfirmDialog
        role="dialog"
        title={readiness.title}
        confirmLabel={action.label}
        cancelLabel={copy.cancel}
        closeLabel={copy.close}
        confirmVariant="primary"
        confirmDisabled={busy}
        confirmBusy={busy}
        onConfirm={action.onClick}
        onCancel={onClose}
        onClose={onClose}
        returnFocusRef={shareButtonRef}
        descriptionId={descriptionId}
      >
        {content}
      </HubConfirmDialog>
    )

  return (
    <CanvasDialog
      role="dialog"
      title={readiness.title}
      closeLabel={copy.close}
      onClose={onClose}
      returnFocusRef={shareButtonRef}
      descriptionId={descriptionId}
      footerButtons={[{ content: copy.dismiss, onClick: onClose }]}
    >
      {content}
    </CanvasDialog>
  )
}
