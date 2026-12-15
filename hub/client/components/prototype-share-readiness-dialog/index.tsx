import { useId, type RefObject } from "react"

import type { ShareReadiness } from "@utils/resolve-prototype-share-readiness"
import { readinessCopy as copy } from "@utils/resolve-prototype-share-readiness/en"
import { publicationCopy } from "@utils/resolve-prototype-publication/en"

import { BranchPublication } from "../prototype-branch-publication"
import { CanvasDialog } from "../prototype-canvas-dialog"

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
  return (
    <CanvasDialog
      role="alertdialog"
      title={readiness.title}
      closeLabel={copy.close}
      onClose={onClose}
      returnFocusRef={shareButtonRef}
      descriptionId={descriptionId}
      footerButtons={[
        { content: action ? copy.cancel : copy.dismiss, onClick: onClose },
        ...(action
          ? [
              {
                buttonType: "primary" as const,
                content: action.label,
                disabled: busy,
                "aria-busy": busy || undefined,
                onClick: action.onClick,
              },
            ]
          : []),
      ]}
    >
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
    </CanvasDialog>
  )
}
